const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const {NotificationModel} = require('../models/NotificationModel');
const {isAuthenticated} = require('../middlewares/authMiddleware');
const {notificationAudience, isNotificationAdmin} = require('../utils/notificationAudience');
router.use(isAuthenticated);

async function listNotifications(req, res, limit) {
  try {
    const audience = notificationAudience(req.user);
    const [notifications, unreadCount] = await Promise.all([
      NotificationModel.find(audience).populate('orderId').sort({createdAt: -1}).limit(limit).lean(),
      NotificationModel.countDocuments({...audience, isRead: {$ne: true}})
    ]);
    res.json({success: true, unreadCount, notifications: notifications.map(notification => ({...notification, isRead: notification.isRead === true}))});
  } catch (err) { res.status(500).json({error: err.message}); }
}

router.get('/admin', (req, res) => {
  if (!isNotificationAdmin(req.user)) return res.status(403).json({success: false, message: 'Access denied. Admin only.'});
  return listNotifications(req, res, 50);
});
router.get('/', (req, res) => listNotifications(req, res, isNotificationAdmin(req.user) ? 50 : 20));
router.get('/unread-count', async (req, res) => {
  try {
    const count = await NotificationModel.countDocuments({...notificationAudience(req.user), isRead: {$ne: true}});
    res.json({success: true, count});
  } catch (err) { res.status(500).json({error: err.message}); }
});
router.put('/mark-read', async (req, res) => {
  try {
    await NotificationModel.updateMany({...notificationAudience(req.user), isRead: {$ne: true}}, {$set: {isRead: true}});
    res.json({success: true, message: 'All notifications marked as read.'});
  } catch (err) { res.status(500).json({error: err.message}); }
});
router.put('/:id/read', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({success: false, message: 'Invalid notification ID.'});
    const notification = await NotificationModel.findOneAndUpdate({_id: req.params.id, ...notificationAudience(req.user)}, {$set: {isRead: true}});
    if (!notification) return res.status(404).json({success: false, message: 'Notification not found.'});
    res.json({success: true, message: 'Notification marked as read.'});
  } catch (err) { res.status(500).json({error: err.message}); }
});
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({success: false, message: 'Invalid notification ID.'});
    const notification = await NotificationModel.findOneAndDelete({_id: req.params.id, ...notificationAudience(req.user)});
    if (!notification) return res.status(404).json({success: false, message: 'Notification not found.'});
    res.json({success: true, message: 'Notification deleted.'});
  } catch (err) { res.status(500).json({error: err.message}); }
});
module.exports = router;
