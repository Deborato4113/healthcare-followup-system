const Notification = require("../models/Notification");
const { parsePaging, pageInfo } = require("../utils/paginate");
const { handleError } = require("../utils/http");

// What this person may see: alerts for their clinic that are meant for their role
const visibleTo = (req) => ({ clinic: req.clinicId, roles: req.user.role });

const present = (n, userId) => {
  const o = n.toObject ? n.toObject() : { ...n };
  const read = (o.readBy || []).map(String).includes(String(userId));
  delete o.readBy;
  delete o.roles;
  return { ...o, read };
};

// GET /api/notifications?page=&limit=&unread=1
async function listNotifications(req, res) {
  try {
    const paging = parsePaging({ ...req.query, page: req.query.page || 1 }, { defaultLimit: 20, maxLimit: 50 });
    const filter = visibleTo(req);
    const unreadFilter = { ...filter, readBy: { $ne: req.user._id } };
    const [items, total, unread] = await Promise.all([
      Notification.find(req.query.unread === "1" ? unreadFilter : filter).sort({ createdAt: -1 }).skip(paging.skip).limit(paging.limit),
      Notification.countDocuments(req.query.unread === "1" ? unreadFilter : filter),
      Notification.countDocuments(unreadFilter),
    ]);
    res.json({ items: items.map((n) => present(n, req.user._id)), unread, ...pageInfo(total, paging) });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/notifications/unread-count  (cheap; the sidebar asks every minute)
async function unreadCount(req, res) {
  try {
    res.json({ unread: await Notification.countDocuments({ ...visibleTo(req), readBy: { $ne: req.user._id } }) });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/notifications/:id/read
async function markRead(req, res) {
  try {
    await Notification.updateOne({ _id: req.params.id, ...visibleTo(req) }, { $addToSet: { readBy: req.user._id } });
    res.json({ message: "Marked as read" });
  } catch (err) {
    handleError(res, err);
  }
}

// POST /api/notifications/read-all
async function markAllRead(req, res) {
  try {
    await Notification.updateMany({ ...visibleTo(req), readBy: { $ne: req.user._id } }, { $addToSet: { readBy: req.user._id } });
    res.json({ message: "All marked as read" });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { listNotifications, unreadCount, markRead, markAllRead };
