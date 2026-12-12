const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const TEST_PASSWORD = 'TestPassword@123';

const CT_ACCURACY_CLASS_LIMITS = {
  '0.1': [
    { load: '120%', ratioLimit: 0.1, phaseLimit: 5 },
    { load: '100%', ratioLimit: 0.1, phaseLimit: 5 },
    { load: '20%', ratioLimit: 0.2, phaseLimit: 8 },
    { load: '5%', ratioLimit: 0.4, phaseLimit: 15 },
  ],
  '0.2': [
    { load: '120%', ratioLimit: 0.2, phaseLimit: 10 },
    { load: '100%', ratioLimit: 0.2, phaseLimit: 10 },
    { load: '20%', ratioLimit: 0.35, phaseLimit: 15 },
    { load: '5%', ratioLimit: 0.75, phaseLimit: 30 },
  ],
  '0.5': [
    { load: '120%', ratioLimit: 0.5, phaseLimit: 30 },
    { load: '100%', ratioLimit: 0.5, phaseLimit: 30 },
    { load: '20%', ratioLimit: 0.75, phaseLimit: 45 },
    { load: '5%', ratioLimit: 1.5, phaseLimit: 90 },
  ],
  '1': [
    { load: '120%', ratioLimit: 1.0, phaseLimit: 60 },
    { load: '100%', ratioLimit: 1.0, phaseLimit: 60 },
    { load: '20%', ratioLimit: 1.5, phaseLimit: 90 },
    { load: '5%', ratioLimit: 3.0, phaseLimit: 180 },
  ],
  '3': [
    { load: '120%', ratioLimit: 3.0, phaseLimit: null },
    { load: '50%', ratioLimit: 3.0, phaseLimit: null },
  ],
  '5': [
    { load: '120%', ratioLimit: 5.0, phaseLimit: null },
    { load: '50%', ratioLimit: 5.0, phaseLimit: null },
  ],
  '0.2S': [
    { load: '120%', ratioLimit: 0.2, phaseLimit: 10 },
    { load: '100%', ratioLimit: 0.2, phaseLimit: 10 },
    { load: '20%', ratioLimit: 0.2, phaseLimit: 10 },
    { load: '5%', ratioLimit: 0.35, phaseLimit: 15 },
    { load: '1%', ratioLimit: 0.75, phaseLimit: 30 },
  ],
  '0.5S': [
    { load: '120%', ratioLimit: 0.5, phaseLimit: 30 },
    { load: '100%', ratioLimit: 0.5, phaseLimit: 30 },
    { load: '20%', ratioLimit: 0.5, phaseLimit: 30 },
    { load: '5%', ratioLimit: 0.75, phaseLimit: 45 },
    { load: '1%', ratioLimit: 1.5, phaseLimit: 90 },
  ],
};

const PT_ACCURACY_CLASS_LIMITS = {
  '0.1': [{ load: '100%', ratioLimit: 0.1, phaseLimit: 5 }],
  '0.2': [{ load: '100%', ratioLimit: 0.2, phaseLimit: 10 }],
  '0.5': [{ load: '100%', ratioLimit: 0.5, phaseLimit: 20 }],
  '1': [{ load: '100%', ratioLimit: 1.0, phaseLimit: 40 }],
  '3': [{ load: '100%', ratioLimit: 3.0, phaseLimit: null }],
};

const CT_PROTECTION_CLASS_LIMITS = {
  '5P': { maxCurrentError: 1.0, maxPhaseError: 60, maxCompositeError: 5.0 },
  '10P': { maxCurrentError: 3.0, maxPhaseError: null, maxCompositeError: 10.0 },
  '15P': { maxCurrentError: 5.0, maxPhaseError: null, maxCompositeError: 15.0 },
};

const PT_PROTECTION_CLASS_LIMITS = {
  '3P': { maxCurrentError: 3.0, maxPhaseError: 120, maxCompositeError: null },
  '6P': { maxCurrentError: 6.0, maxPhaseError: 240, maxCompositeError: null },
};

async function seedAccuracyLimits() {
  const AccuracyLimit = require('../../models/AccuracyLimit.cjs');
  const seedForType = async (transformerType, meteringLimits, protectionLimits) => {
    for (const [accuracyClass, limits] of Object.entries(meteringLimits)) {
      await AccuracyLimit.findOneAndUpdate(
        { transformerType, coreType: 'metering', accuracyClass },
        { transformerType, coreType: 'metering', accuracyClass, limits },
        { upsert: true, new: true }
      );
    }
    for (const [protectionClass, limits] of Object.entries(protectionLimits)) {
      await AccuracyLimit.findOneAndUpdate(
        { transformerType, coreType: 'protection', protectionClass },
        {
          transformerType,
          coreType: 'protection',
          protectionClass,
          maxCurrentError: limits.maxCurrentError,
          maxPhaseError: limits.maxPhaseError,
          maxCompositeError: limits.maxCompositeError,
        },
        { upsert: true, new: true }
      );
    }
    await AccuracyLimit.findOneAndUpdate(
      { transformerType, coreType: 'ps' },
      {
        transformerType,
        coreType: 'ps',
        psRatioErrorLimit: 0.25,
        psExcitationMultiplier: 1.5,
      },
      { upsert: true, new: true }
    );
  };

  await seedForType('CT', CT_ACCURACY_CLASS_LIMITS, CT_PROTECTION_CLASS_LIMITS);
  await seedForType('PT', PT_ACCURACY_CLASS_LIMITS, PT_PROTECTION_CLASS_LIMITS);
}

const ROLE_USERS = [
  {
    key: 'admin',
    employeeId: 'ADM001',
    fullName: 'Test Admin',
    designation: 'Admin',
    department: 'Management',
    departments: ['Management'],
    mobileNumber: '9000000001',
    canTestCT: true,
    canTestPT: true,
  },
  {
    key: 'entry',
    employeeId: 'ENT001',
    fullName: 'Test Entry Operator',
    designation: 'Entry Operator',
    department: 'Office',
    departments: ['Office'],
    mobileNumber: '9000000002',
    canTestCT: false,
    canTestPT: false,
  },
  {
    key: 'core',
    employeeId: 'COR001',
    fullName: 'Core Tester One',
    designation: 'Tester',
    department: 'Core Test',
    departments: ['Core Test'],
    mobileNumber: '9000000003',
    canTestCT: true,
    canTestPT: false,
  },
  {
    key: 'secondary',
    employeeId: 'SEC001',
    fullName: 'Secondary Tester One',
    designation: 'Tester',
    department: 'Secondary Test',
    departments: ['Secondary Test'],
    mobileNumber: '9000000004',
    canTestCT: true,
    canTestPT: false,
  },
  {
    key: 'primary',
    employeeId: 'PRI001',
    fullName: 'Primary Tester One',
    designation: 'Tester',
    department: 'Primary Test',
    departments: ['Primary Test'],
    mobileNumber: '9000000005',
    canTestCT: true,
    canTestPT: false,
  },
  {
    key: 'heating',
    employeeId: 'HET001',
    fullName: 'Heating Operator One',
    designation: 'Operator',
    department: 'Heating',
    departments: ['Heating'],
    mobileNumber: '9000000006',
    canTestCT: true,
    canTestPT: true,
  },
  {
    key: 'final',
    employeeId: 'FIN001',
    fullName: 'Final Tester One',
    designation: 'Tester',
    department: 'Final Test',
    departments: ['Final Test'],
    mobileNumber: '9000000007',
    canTestCT: true,
    canTestPT: false,
  },
  {
    key: 'ptPretest',
    employeeId: 'PTP001',
    fullName: 'PT Pretester One',
    designation: 'Tester',
    department: 'PT Pretest',
    departments: ['PT Pretest'],
    mobileNumber: '9000000008',
    canTestCT: false,
    canTestPT: true,
  },
  {
    key: 'ptFinal',
    employeeId: 'PTT001',
    fullName: 'PT Tester One',
    designation: 'Tester',
    department: 'PT Test',
    departments: ['PT Test'],
    mobileNumber: '9000000009',
    canTestCT: false,
    canTestPT: true,
  },
];

async function seedUsers() {
  const { UserModel } = require('../../models/UserModel');
  const hashedPassword = await bcrypt.hash(TEST_PASSWORD, 8);

  for (const spec of ROLE_USERS) {
    await UserModel.findOneAndUpdate(
      { employeeId: spec.employeeId },
      {
        employeeId: spec.employeeId,
        password: hashedPassword,
        fullName: spec.fullName,
        mobileNumber: spec.mobileNumber,
        emailId: `${spec.employeeId.toLowerCase()}@advent.test`,
        designation: spec.designation,
        department: spec.department,
        departments: spec.departments,
        dateOfJoining: new Date('2025-01-01T00:00:00Z'),
        employmentType: 'Permanent',
        transformerSkills: {
          canTestCT: spec.canTestCT,
          canTestPT: spec.canTestPT,
        },
        activeStatus: true,
      },
      { upsert: true, new: true }
    );
  }
}

async function loginRoleAgents(app) {
  const agents = {};
  for (const spec of ROLE_USERS) {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/auth/login')
      .send({ employeeId: spec.employeeId, password: TEST_PASSWORD });

    if (res.status !== 200 || !res.body?.success) {
      throw new Error(`Failed to log in ${spec.employeeId}: ${res.status} ${JSON.stringify(res.body)}`);
    }

    agents[spec.key] = {
      agent,
      token: res.body.token,
      user: res.body.user,
      spec,
    };
  }
  return agents;
}

async function startTestServer() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });

  const mongoUri = replSet.getUri();
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0';
  process.env.MONGO_URL = mongoUri;
  process.env.SESSION_SECRET = 'test-session-secret-advent-engineers';
  process.env.JWT_SECRET = 'test-jwt-secret-advent-engineers';
  process.env.FRONTEND_URL = 'http://localhost:3000';

  const server = require('../../index');
  await server.dbReady;

  await seedAccuracyLimits();
  await seedUsers();
  const roles = await loginRoleAgents(server.app);

  async function stop() {
    await server.sessionStore.close();
    try {
      if (server.io) {
        await new Promise((resolve) => server.io.close(() => resolve()));
      }
    } catch (_err) {
      // ignore socket close errors on teardown
    }
    try {
      await new Promise((resolve) => server.close(() => resolve()));
    } catch (_err) {
      // ignore server close errors on teardown
    }
    try {
      await mongoose.disconnect();
    } catch (_err) {
      // ignore disconnect errors
    }
    try {
      await replSet.stop();
    } catch (_err) {
      // ignore replSet stop errors
    }
  }

  return {
    server,
    app: server.app,
    replSet,
    mongoUri,
    roles,
    TEST_PASSWORD,
    stop,
  };
}

module.exports = {
  startTestServer,
  seedAccuracyLimits,
  seedUsers,
  TEST_PASSWORD,
  ROLE_USERS,
};
