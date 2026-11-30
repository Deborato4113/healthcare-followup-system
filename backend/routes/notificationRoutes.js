const express = require("express");
const { listNotifications, unreadCount, markRead, markAllRead } = require("../controllers/notificationController");
const { protect } = require("../middleware/auth");
const { validateIdParam } = require("../utils/http");

const router = express.Router();
router.use(protect);

router.get("/", listNotifications);
router.get("/unread-count", unreadCount);
router.post("/read-all", markAllRead);
router.post("/:id/read", validateIdParam, markRead);

module.exports = router;
