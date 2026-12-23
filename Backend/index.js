if (process.env.NODE_ENV !== 'test') {
  require("dotenv").config({ path: require('path').join(__dirname, '.env'), override: true });

  const dns = require('dns');
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
  } catch (e) {
    console.warn("Could not set custom DNS servers:", e);
  }
}

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');

const PORT = process.env.PORT || 3002;
const uri = process.env.MONGO_URL;

// --- RATE LIMITERS ---
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'production' ? 10000 : 100000, // Generous limit for polling & real-time updates
  message: { success: false, message: 'Too many requests from this IP, please try again after 15 minutes' }
});

const { OrderModel } = require('./models/OrderModel');
const { UserModel } = require('./models/UserModel');
const { MeteringCoreTestModel } = require("./models/MeteringCoreTestModel");
const { ProtectionCoreTestModel } = require("./models/ProtectionCoreTestModel");
const { TransformerModel } = require("./models/TransformerModel");
const { SecondaryMeteringTestModel } = require("./models/SecondaryMeteringTestModel");
const AccuracyLimit = require('./models/AccuracyLimit.cjs');
// const VerifyUser = require('./middlewares/VeriifyUser');
// const UsersModel = require("./model/UsersModel");
const { CounterModel } = require("./models/CounterModel");
const { isAuthenticated, isAdmin } = require('./middlewares/authMiddleware');
const { STAGES, canTestStage, pendingStages } = require('./utils/stageApproval');
const { upload, cloudinary } = require('./config/cloudinary'); // Cloudinary upload middleware
const heatingRecordRoutes = require('./routes/heatingRecordRoutes'); // Heating Record Routes
const ptHeatingRecordRoutes = require('./routes/ptHeatingRecordRoutes'); // PT Heating Record Routes
const { HeatingRecordModel } = require('./models/HeatingRecordModel');
const { CoreVendorModel } = require("./models/CoreVendorModel");
const notificationRoutes = require('./routes/notificationRoutes');
const { NotificationModel } = require('./models/NotificationModel');
const { FailedCoreModel } = require("./models/FailedCoreModel");
const { FailedTransformerModel } = require("./models/FailedTransformerModel");
const ReadyTransformerModel = require("./models/ReadyTransformerModel");


const app = express();
app.set('trust proxy', 1); // Trust first proxy for Render deployment and rate limiting

const dbReady = mongoose
  .connect(uri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 45000 })
  .then(async () => {
    console.log("MongoDB is connected successfully");

    try {
      const collection = mongoose.connection.collection('failedcores');
      await collection.dropIndex('orderId_1_internalCoreNo_1');
      console.log("Successfully dropped duplicate index on failedcores.");
      
      const notifCollection = mongoose.connection.collection('notifications');
      await notifCollection.dropIndex('type_1_orderId_1');
      console.log("Successfully dropped restrictive unique index on notifications.");
    } catch (e) {
      if (e.code !== 27) { // 27 is IndexNotFound
        console.warn("Non-fatal error dropping index:", e.message);
      }
    }

    await seedCoreVendors();
    const { runInitialMigration } = require('./services/notificationService');
    await runInitialMigration();
  })
  .catch((err) => console.error(err));

// --- SEEDING LOGIC ---
async function seedCoreVendors() {
  try {
    const count = await CoreVendorModel.countDocuments();
    if (count === 0) {
      const initialVendors = [
        { vendor_no: 1, vendor_name: "ABC Electricals", status: "active" },
        { vendor_no: 2, vendor_name: "Precision Cores Pvt Ltd", status: "active" },
        { vendor_no: 3, vendor_name: "Shakti Transformers", status: "active" },
        { vendor_no: 4, vendor_name: "Omega Core Industries", status: "active" },
        { vendor_no: 5, vendor_name: "Delta Magnetic Cores", status: "active" }
      ];
      await CoreVendorModel.insertMany(initialVendors);
      console.log("Core Vendors seeded successfully");
    }
  } catch (err) {
    console.error("Error seeding core vendors:", err);
  }
}

// --- AUTHENTICATION SETUP ---
const session = require('express-session');
const passport = require('passport');
const bcrypt = require('bcryptjs'); // Needed for seeding later
require('./config/passportConfig')(passport);
const authRoutes = require('./routes/authRoutes');
const taskRoutes = require('./routes/taskRoutes');
const meteringTestRoutes = require('./routes/meteringTestRoutes');
const protectionTestRoutes = require('./routes/protectionTestRoutes');

// 1. CORS (Must be first)
const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:3000', 'http://localhost:5001', 'http://127.0.0.1:3000'];
app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || origin === "http://localhost" || origin.startsWith("http://localhost:")) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));

// 1.5 Security Headers
app.use(helmet());
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));
app.use((req, res, next) => {
  mongoSanitize.sanitize(req.body);
  mongoSanitize.sanitize(req.params);
  mongoSanitize.sanitize(req.query);
  next();
}); // Prevent NoSQL Injection without crashing Express 5

// 2. Session Config
const { MongoStore } = require('connect-mongo');
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  throw new Error("CRITICAL SECURITY ERROR: SESSION_SECRET is not configured in environment variables!");
}

const sessionStore = MongoStore.create({ mongoUrl: process.env.MONGO_URL, collectionName: 'sessions' });
app.use(session({
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: {
    secure: process.env.NODE_ENV === 'production', // Must be true for cross-origin on HTTPS
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', // Required for cross-domain cookies
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 // 1 day
  }
}));

// 3. Passport Config
app.use(passport.initialize());
app.use(passport.session());

// Debug Middleware: Log Session info for every request
app.use((req, res, next) => {
  console.log(`[${req.method}] ${req.url} - SessionID: ${req.sessionID} - User: ${req.user ? req.user.employeeId : 'Guest'}`);
  next();
});

// Enable Pre-Flight for all routes
// app.options('*', cors()); // Removed to fix PathError crash

// Routes
app.use('/api/auth', authRoutes);
app.use('/api', globalLimiter); // Apply global limiter to all /api routes
app.use('/api/transformers', require('./routes/transformerRoutes')); // Move above taskRoutes to avoid shadowing
app.use('/api', taskRoutes); // Mounted at /api
app.use('/api', meteringTestRoutes); // Mounted at /api/metering-tests
app.use('/api', protectionTestRoutes); // Mounted at /api/protection-tests
app.use('/api/core-tests', require('./routes/coreTestRoutes')); // Generic Route
app.use('/api/final', require('./routes/finalTestRoutes')); // New Final Test Routes
app.use('/api/dashboard', require('./routes/dashboardRoutes')); // New Dashboard Stats Route
app.use('/api/failed-cores', require('./routes/failedCoreRoutes')); // Failed Core Management
app.use('/api/failed-transformers', require('./routes/failedTransformerRoutes')); // Failed Transformer Management
app.use('/api/return-forms', require('./routes/returnFormRoutes')); // New Return Form Routes
app.use('/api/pt-tests', require('./routes/ptTestRoutes')); // PT Testing Routes
app.use('/api/pt-pretests', require('./routes/ptPretestRoutes')); // PT Pretesting Routes
app.use('/api/pt-timer', require('./routes/ptTimerRoutes')); // PT Delay Timer Tracking
app.use('/api/ct-timer', require('./routes/ctTimerRoutes')); // CT Delay Timer Tracking
app.use('/api/heating-record', heatingRecordRoutes); // Heating Record Routes
app.use('/api/pt-heating-record', ptHeatingRecordRoutes); // PT Heating Record Routes
app.use('/api/accuracy-limits', require('./routes/accuracyLimits.cjs')); // Accuracy Limits Management
app.use('/api/core-vendors', require('./routes/coreVendorRoutes')); // Core Vendors Management
app.use('/api/notifications', notificationRoutes); // Persistent Notifications
app.use('/api/ready-transformers', require('./routes/readyTransformerRoutes')); // Ready Transformers System
app.use('/api/pre-test-batches', require('./routes/preTestBatchRoutes')); // Pre-Test Batch Management
app.use('/api/database-admin', require('./routes/databaseAdminRoutes')); // Database Management (Delete/Cleanup)
app.use('/api/pt-inspection', require('./routes/ptInspectionRoutes')); // PT Inspection Batch Management
app.use('/api/ct-inspection', require('./routes/ctInspectionRoutes')); // CT Inspection Batch Management

// Provide configuration for Protection Classes dynamically to the frontend
app.get('/api/protection-limits', (req, res) => {
  const { PROTECTION_CLASS_LIMITS } = require('./utils/protectionLimits');
  res.json({ success: true, data: PROTECTION_CLASS_LIMITS });
});
// ----------------------------




// 1. Helper: Atomic Sequence Generator
async function getNextSequenceValue(sequenceName) {
  const sequenceDocument = await CounterModel.findOneAndUpdate(
    { id: sequenceName },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return sequenceDocument.seq;
}



// Order routes are handled by orderRoutes
const orderRoutes = require('./routes/orderRoutes');
app.use('/api', orderRoutes);

// 4. Method: Get Pending Notifications (Admin View)
async function getAdminNotifications(req, res) {
  try {
    const pendingOrders = await OrderModel.find({ isApproved: false })
      .select("jobId clientName quantity createdAt")
      .sort({ createdAt: -1 })
      .lean();

    const unreadCount = await OrderModel.countDocuments({ isRead: false });

    res.status(200).json({
      success: true,
      unreadCount,
      pendingOrders
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// 5. This is how you fetch the list for a specific worker. It joins (populates) the Order data so you can check the assignment.
const getWorkerTasks = async (req, res) => {
  try {
    const { workerName, role } = req.query; // e.g., "Rahul Sharma", "core"

    // 1. Find transformers where the current stage matches the worker's role
    // 2. Populate 'orderId' to check if THIS specific worker is assigned
    const tasks = await TransformerModel.find({ currentStage: role })
      .populate({
        path: 'orderId',
        match: { [`assignments.${role}_tester`]: workerName } // Dynamic key check
      })
      .lean();

    // 3. Filter out transformers where the worker isn't the assigned one for this job
    const assignedTasks = tasks.filter(t => t.orderId !== null);

    res.status(200).json(assignedTasks);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Default root route removed so React frontend can be served
// app.get("/", (req, res) => {
//   res.send("Backend running successfully");
// });


// --- BATCH APPROVAL ROUTE (New) ---
// --- EXISTING ROUTES ---
// get allorders
app.get("/allorders", isAuthenticated, require('./controllers/orderController').getAllOrders);






// --- NEW: Report Detail API for Admin ---
// Returns full transformer data with populated order and a flattened 'readings' field for the current stage
// Mounted reports route
app.use('/', require('./routes/reportRoutes'));
//primary Metering test handle
// Mounted legacy transformer test routes
app.use('/api', require('./routes/transformerTestRoutes'));

// ✅ APPROVE TRANSFORMER STAGE (Secondary -> Primary)
// ✅ APPROVE TRANSFORMER STAGE (Secondary -> Primary)
//primary protection test handle
// -------------------------------------------------------------------
// STRICT APPROVAL ROUTES
// -------------------------------------------------------------------
const StrictApproval = require('./schema/StrictApprovalSchema');

app.post('/api/strict-approvals/request', isAuthenticated, async (req, res) => {
  try {
    const { orderId, unitId, coreType, failureReason } = req.body || {};
    const testType = req.body.testType === 'After Primary Testing' ? 'Primary Testing' : req.body.testType;
    const stage = Object.keys(STAGES).find(key => STAGES[key].label === testType);
    if (!stage || typeof failureReason !== 'string' || !failureReason.trim()) return res.status(400).json({ success: false, message: 'Invalid approval request.' });
    await mongoose.connection.transaction(async session => {
      const transformer = await TransformerModel.findOne({ uniqueId: unitId, orderId }).session(session);
      if (!transformer) throw Object.assign(new Error('Transformer not found.'), { status: 404 });
      const retesting = transformer.currentStage === 'secondary_failed' && canTestStage(req.user, transformer, 'secondary');
      if (!canTestStage(req.user, transformer, stage) && !retesting) throw Object.assign(new Error('Not assigned to this testing stage.'), { status: 403 });
      if (![stage, 'secondary_failed'].includes(transformer.currentStage)) throw Object.assign(new Error('Transformer is not awaiting this stage.'), { status: 409 });
      if (await StrictApproval.exists({ unitId, status: 'Pending' }).session(session)) throw Object.assign(new Error('An approval request is already pending.'), { status: 409 });
      const order = await OrderModel.findById(orderId).session(session);
      await new StrictApproval({ orderId, jobId: transformer.jobId, unitId, clientName: order.clientName,
        coreType, testType, failureReason, requestedBy: req.user.fullName,
        testData: transformer.testHistory[stage + '_test']?.toObject(), status: 'Pending'
      }).save({ session });
      transformer.currentStage = 'admin_review';
      transformer.adminReviewDetails = { returnTargetStage: stage, requestedAt: new Date() };
      await transformer.save({ session });
      await new NotificationModel({ recipientRole: 'admin', type: 'STRICT_APPROVAL_REQUESTED', orderId,
        jobId: transformer.jobId, unitId, message: 'Strict Approval Required: Job ' + transformer.jobId + ' (Unit: ' + unitId + ') - ' + failureReason.split(' | ')[0]
      }).save({ session });
    });
    res.status(201).json({ success: true, message: 'Strict approval requested successfully' });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
});

app.get('/api/strict-approvals', isAdmin, async (req, res) => {
  try {
    const approvals = await StrictApproval.find({}).populate('orderId').sort({ createdAt: -1 }).lean();
    res.json(approvals);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/api/strict-approvals/:id/resolve', isAdmin, async (req, res) => {
  try {
    await mongoose.connection.transaction(async (session) => {
    const { approved, adminComments } = req.body || {};
    if (typeof approved !== 'boolean') throw Object.assign(new Error('approved must be a boolean.'), { status: 400 });

    const approval = await StrictApproval.findById(req.params.id).session(session);
    if (!approval) {
      throw Object.assign(new Error('Request not found'), { status: 404 });
    }

    if (approval.status !== 'Pending') throw Object.assign(new Error('This request is already resolved.'), { status: 409 });
    approval.status = approved ? 'Approved' : 'Rejected';
    approval.resolvedBy = req.user.fullName;
    approval.resolutionRemark = adminComments;
    await approval.save({ session });
    
    // Mark the notification as read specifically for this unit
    await NotificationModel.updateMany(
      { 
        jobId: approval.jobId, 
        unitId: approval.unitId,
        type: 'STRICT_APPROVAL_REQUESTED', 
        recipientRole: 'admin' 
      },
      { $set: { isRead: true } }
    ).session(session);

    // ✅ If approved, move the transformer to the next stage
    if (approval.unitId) {
      const transformer = await TransformerModel.findOne({ uniqueId: approval.unitId }).session(session);
      if (!transformer) throw Object.assign(new Error('Transformer not found'), { status: 404 });
      if (transformer) {
        let historyKey = 'secondary_test';
        let targetStageApprove = 'primary';
        let targetStageReject = 'secondary';

        if (approval.testType === 'Primary Testing') {
          historyKey = 'primary_test';
          targetStageApprove = 'final';
          targetStageReject = 'primary';
        } else if (approval.testType === 'Final Testing') {
          historyKey = 'final_test';
          targetStageApprove = 'shipped';
          targetStageReject = 'final';
        }

        if (![targetStageReject, 'admin_review', 'secondary_failed'].includes(transformer.currentStage)) throw Object.assign(new Error('Transformer has advanced beyond this request.'), { status: 409 });
        if (targetStageReject === 'primary' && !transformer.isHeatingApproved) {
          const parent = await OrderModel.findById(transformer.orderId).session(session);
          if (parent?.assignments.some(a => a.stage === 'heating')) targetStageApprove = 'heating';
        }
        if (approved) {
          transformer.currentStage = targetStageApprove;
          if (!transformer.testHistory) transformer.testHistory = {};
          if (!transformer.testHistory[historyKey]) transformer.testHistory[historyKey] = {};
          transformer.testHistory[historyKey].status = 'Completed';
          transformer.testHistory[historyKey].adminApproved = true;
          transformer.testHistory[historyKey].approvalDate = new Date();
          await require('./models/FailedTransformerModel').FailedTransformerModel.updateMany({
            transformerId: transformer._id, stage: targetStageReject.toUpperCase() + '_TESTING',
            status: { $in: ['FAILED', 'TREATED'] }
          }, { $set: { status: 'RESOLVED', resolutionRemarks: adminComments } }, { session });

          console.log(`[STRICT APPROVAL] Transformer ${approval.unitId} approved and moved to ${targetStageApprove}.`);
        } else {
          const { FailedTransformerModel } = require('./models/FailedTransformerModel');
          transformer.currentStage = 'admin_review';
          transformer.adminReviewDetails = {
            lockedStage: targetStageReject,
            returnTargetStage: targetStageReject,
            failureReason: `Strict Approval Rejected: ${approval.failureReason}`,
            requestedAt: new Date()
          };
          console.log(`[STRICT APPROVAL] Transformer ${approval.unitId} rejected and moved to Failed Transformers (admin-review).`);
          
          const existingFailure = await FailedTransformerModel.findOne({
              transformerId: transformer._id,
              coreType: approval.coreType || "COMPLETE UNIT"
          }).session(session);

          if (!existingFailure) {
              const failedRecord = new FailedTransformerModel({
                  transformerId: transformer._id,
                  transformerUniqueId: transformer.uniqueId,
                  orderId: transformer.orderId || approval.orderId,
                  jobNumber: transformer.jobId || approval.jobId,
                  clientName: transformer.clientName || approval.clientName,
                  coreType: approval.coreType || "COMPLETE UNIT",
                  testType: approval.testType || "Unknown Testing",
                  failureParameters: { failedStage: targetStageReject },
                  failureReason: `Strict Approval Rejected: ${approval.failureReason}`,
                  reportedBy: "Admin",
                  stage: targetStageReject.toUpperCase() + "_TESTING",
                  status: "FAILED"
              });
              await failedRecord.save({ session });
          } else {
              existingFailure.failureReason = `Strict Approval Rejected: ${approval.failureReason}`;
              existingFailure.status = "FAILED";
              await existingFailure.save({ session });
          }
        }
        transformer.markModified('testHistory');
        await transformer.save({ session });

        // Update Order if it needs to transition
        if (approved && transformer.orderId) {
          const order = await OrderModel.findById(transformer.orderId).session(session);
          if (order) {
            const { handleOrderCompletion } = require('./services/notificationService');

            // 1. Send Assignment Notification if this is the FIRST unit to reach this stage
            // This ensures testers are notified as soon as work is available, even if others are pending.
            if (targetStageApprove !== 'shipped' && approved) {
              const existingNotification = await NotificationModel.findOne({
                orderId: order._id,
                recipientRole: targetStageApprove,
                type: 'ASSIGNMENT'
              }).session(session);

              if (!existingNotification) {
                // We follow the "regular notification" style requested by the user
                const nextStageAssignments = order.assignments.filter(a => a.stage === targetStageApprove);
                for (const assignment of nextStageAssignments) {
                  await new NotificationModel({
                    recipientName: assignment.testerName,
                    recipientRole: targetStageApprove,
                    message: `New testing task assigned: Job ${order.jobId} (${order.clientName || 'Active Order'})`,
                    type: 'ASSIGNMENT',
                    orderId: order._id,
                    jobId: order.jobId
                  }).save({ session });
                }
                console.log(`[STRICT APPROVAL] First unit reached ${targetStageApprove}. Assignment notification sent for ${order.jobId}.`);
              }
            }

            // 2. Global Order Stage Transition (if ALL units are now past the previous stage)
            if (order.currentStage !== targetStageApprove && order.currentStage !== 'completed') {
              const pendingTotalCount = await TransformerModel.countDocuments({
                $or: [
                  { orderId: transformer.orderId },
                  { orderId: transformer.orderId.toString() },
                  { jobId: transformer.jobId }
                ],
                currentStage: targetStageApprove === 'shipped' ? { $ne: 'shipped' } : { $in: pendingStages(targetStageReject) }
              }).session(session);
              
              if (pendingTotalCount === 0) {
                if (targetStageApprove === 'shipped') {
                  const oldStatus = order.status;
                  order.currentStage = 'completed';
                  order.status = 'COMPLETED';
                  if (order.completionStages) order.completionStages.final = true;
                  await order.save({ session });
                  await handleOrderCompletion(order, oldStatus, session);
                  console.log(`[STRICT APPROVAL] All units shipped. Order ${order.jobId} marked as COMPLETED.`);
                } else {
                  order.currentStage = targetStageApprove;
                  if (order.completionStages) {
                    if (targetStageReject === 'secondary') order.completionStages.secondary = true;
                    if (targetStageReject === 'primary') order.completionStages.primary = true;
                  }
                  await order.save({ session });
                  // Note: We don't call notifyNextStage here because we already sent it for the "first unit" above
                  console.log(`[STRICT APPROVAL] Order ${order.jobId} transitioned to ${targetStageApprove}.`);
                }
              }
            }
            await require('./utils/secondaryCompletion').reconcileSecondary(order._id, session);
          }
        }
      }
    }

    });
    res.json({ success: true, message: 'Request resolved successfully' });
  } catch (error) {
    console.error("Resolution Error:", error);
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
});

// GET /api/dashboard/efficiency
// Returns active/delayed testing sessions across stages
app.get('/api/dashboard/efficiency', isAuthenticated, async (req, res) => {
  try {
    const { OrderModel } = require('./models/OrderModel');
    const { TransformerModel } = require('./models/TransformerModel');

    // --- 1. CORE TEST DELAY TRACKING ---
    const orders = await OrderModel.find({
      $or: [
        { 'stageTracking.core.metering.status': { $in: ['In Progress', 'Paused', 'Completed'] } },
        { 'stageTracking.core.protection.status': { $in: ['In Progress', 'Paused', 'Completed'] } },
        { 'stageTracking.core.ps.status': { $in: ['In Progress', 'Paused', 'Completed'] } }
      ],
      $or: [
        { status: { $ne: 'COMPLETED' } },
        { currentStage: { $ne: 'completed' } }
      ]
    });

    const activeTimers = [];
    orders.forEach(order => {
      if (!order.stageTracking || !order.stageTracking.core) return;
      
      // Find the tester assigned to core testing for this order
      const coreAssignment = order.assignments?.find(a => a.stage === 'core');
      const testerName = coreAssignment ? coreAssignment.testerName : "Unassigned";

      const cores = order.stageTracking.core;
      ['metering', 'protection', 'ps'].forEach(type => {
        const timer = cores[type];
        if (timer && timer.status && timer.status !== "Pending" && !timer.isAcknowledged) {
          let elapsedMs = timer.accumulatedTimeMs || 0;
          if (timer.status === "In Progress" && timer.startTime) {
            elapsedMs += (Date.now() - new Date(timer.startTime).getTime());
          }
          
          const allocatedMs = (timer.allocatedMinutes || 0) * 60 * 1000;
          const isDelayed = elapsedMs > allocatedMs;

          // User requested to show only delayed orders or focusing on them
          // We will include the testerName and potentially filter here if "delay only" was literal
          activeTimers.push({
            orderId: order._id,
            jobId: order.jobId,
            clientName: order.clientName,
            testerName: testerName,
            coreType: type.toUpperCase(),
            startTime: timer.startTime,
            status: timer.status,
            allocatedMinutes: timer.allocatedMinutes,
            elapsedMinutes: Math.floor(elapsedMs / 60000),
            elapsedMs: elapsedMs,
            isDelayed: isDelayed
          });
        }
      });
    });

    // --- 2. SECONDARY & PRIMARY TEST DELAY TRACKING ---
    // Fetch all transformers that have test data but are not fully shipped yet
    const transformers = await TransformerModel.find({
      'currentStage': { $ne: 'shipped' },
      $or: [
        { 'testHistory.secondary_test.timerStatus': { $in: ['In Progress', 'Paused', 'Completed'] } },
        { 'testHistory.primary_test.timerStatus': { $in: ['In Progress', 'Paused', 'Completed'] } },
        { 'testHistory.final_test.timerStatus': { $in: ['In Progress', 'Paused', 'Completed'] } }
      ]
    }).populate('orderId').lean();

    transformers.forEach(transformer => {
      // Don't show delays for completely finished orders
      if (transformer.orderId?.status === 'COMPLETED' || transformer.orderId?.currentStage === 'completed' || transformer.orderId?.currentStage === 'shipped') return;

      const stagesToTrack = [
        { stage: 'secondary_test', label: 'SEC', testerField: 'secondary_tester', role: 'secondary' },
        { stage: 'primary_test', label: 'PRI', testerField: 'primary_tester', role: 'primary' },
        { stage: 'final_test', label: 'FINAL', testerField: 'final_tester', role: 'final' }
      ];

      stagesToTrack.forEach(({ stage, label, defaultMins, testerField, role }) => {
        const stageData = transformer.testHistory?.[stage];
        if (stageData && stageData.timerStatus !== "Pending" && !stageData.isAcknowledged) {
          let elapsedMs = stageData.accumulatedTimeMs || 0;
          // Only continuously track time if it's strictly in progress
          if (stageData.timerStatus === "In Progress" && stageData.startTime) {
            elapsedMs += (Date.now() - new Date(stageData.startTime).getTime());
          }
          
          const allocatedMs = (stageData.allocatedMinutes || 0) * 60 * 1000;
          const isDelayed = elapsedMs > allocatedMs;

          if (isDelayed) {
            let orderAssignments = transformer.orderId?.assignments || [];
            let assignment = orderAssignments.find(a => a.stage === role);

            activeTimers.push({
              orderId: transformer.orderId?._id || transformer.orderId,
              jobId: transformer.jobId,
              clientName: transformer.orderId?.clientName || 'Unknown Client',
              testerName: transformer.assignments?.[testerField] || assignment?.testerName || 'Unknown Tester', 
              coreType: `TR-${transformer.uniqueId.split('-').pop()} (${label})`, // E.g., TR-001 (SEC)
              startTime: stageData.startTime,
              status: stageData.timerStatus,
              allocatedMinutes: stageData.allocatedMinutes || 0,
              elapsedMinutes: Math.floor(elapsedMs / 60000),
              elapsedMs: elapsedMs,
              isDelayed: isDelayed
            });
          }
        }
      });
    });

    const delayedOnly = activeTimers.filter(t => t.isDelayed);
    res.json({ success: true, data: delayedOnly });
  } catch (error) {
    console.error("Efficiency API Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/dashboard/efficiency/acknowledge
// Marks a specific delayed timer as acknowledged so it disappears from the dashboard
app.put('/api/dashboard/efficiency/acknowledge', isAuthenticated, async (req, res) => {
  try {
    const { orderId, jobId, coreType } = req.body;
    
    if (!orderId || !coreType) {
      return res.status(400).json({ success: false, message: "Missing orderId or coreType" });
    }

    const { OrderModel } = require('./models/OrderModel');
    const { TransformerModel } = require('./models/TransformerModel');

    // Check if it's a secondary or primary test delay
    if (coreType.includes('(SEC)') || coreType.includes('(PRI)') || coreType.includes('(FINAL)')) {
      const isSecondary = coreType.includes('(SEC)');
      const isPrimary = coreType.includes('(PRI)');
      const isFinal = coreType.includes('(FINAL)');
      
      const stageField = isSecondary ? 'secondary_test' : (isPrimary ? 'primary_test' : 'final_test');
      const label = isSecondary ? 'SEC' : (isPrimary ? 'PRI' : 'FINAL');

      // Find the specific transformer based on the coreType name, e.g., "TR-001 (SEC)"
      const regex = new RegExp(`TR-(\\d+) \\(${label}\\)`);
      const coreNumberMatch = coreType.match(regex);
      
      const transformers = await TransformerModel.find({ jobId });
      let transformer;
      if (coreNumberMatch && coreNumberMatch[1]) {
        const suffix = `-${coreNumberMatch[1]}`;
        transformer = transformers.find(t => t.uniqueId.endsWith(suffix));
      } else {
        // Fallback just in case
        transformer = transformers[0]; 
      }
      
      if (transformer) {
        if (transformer.testHistory && transformer.testHistory[stageField]) {
          transformer.testHistory[stageField].isAcknowledged = true;
          transformer.markModified('testHistory');
          await transformer.save();
          return res.json({ success: true, message: `Marked ${isSecondary ? 'secondary' : 'primary'} test delay as read.` });
        }
      }
    } else {
      // It's a core test delay (METERING, PROTECTION, PS)
      const order = await OrderModel.findById(orderId);
      if (order && order.stageTracking && order.stageTracking.core) {
        const typeKey = coreType.toLowerCase(); // metering, protection, ps
        if (order.stageTracking.core[typeKey]) {
          order.stageTracking.core[typeKey].isAcknowledged = true;
          order.markModified('stageTracking');
          await order.save();
          return res.json({ success: true, message: `Marked ${coreType} test delay as read.` });
        }
      }
    }

    res.status(404).json({ success: false, message: "Timer record not found" });
  } catch (error) {
    console.error("Error acknowledging delay:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

const http = require('http');
const { Server } = require('socket.io');
const { initReservationCleanup } = require('./cron/reservationCleanup');

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin) || origin.startsWith("http://localhost")) {
        return callback(null, true);
      }
      callback(new Error("Not allowed by CORS"));
    },
    credentials: true
  }
});

const path = require('path');
app.use(express.static(path.join(__dirname, 'frontend-build')));
app.use((req, res, next) => {
  if (req.url.startsWith('/api') || req.url.startsWith('/socket.io')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'frontend-build', 'index.html'));
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error("Global Error:", err);
  if (res.headersSent) {
    return next(err);
  }
  
  const isProduction = process.env.NODE_ENV === 'production';
  const statusCode = err.status || 500;
  
  res.status(statusCode).json({
    success: false,
    message: isProduction ? "Internal Server Error" : err.message,
    details: isProduction ? null : err.errors,
    stack: isProduction ? null : err.stack
  });
});

global.io = io; // Make io accessible globally

io.on('connection', (socket) => {
  console.log('Client connected for real-time updates');
  socket.on('disconnect', () => {
    console.log('Client disconnected');
  });
});

if (process.env.NODE_ENV !== 'test') {
  initReservationCleanup();
}

server.listen(PORT, () => {
  console.log(`App Started! Server running on port ${PORT}`);
});

server.app = app;
server.io = io;
server.dbReady = dbReady;
server.sessionStore = sessionStore;
module.exports = server;
