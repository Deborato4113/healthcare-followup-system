const Appointment = require("../models/Appointment");
const Patient = require("../models/Patient");
const { notifyPatient } = require("../utils/notify");

// POST /api/appointments
async function createAppointment(req, res) {
  try {
    const { patient, doctor, scheduledAt, reason } = req.body;

    const appointment = await Appointment.create({ patient, doctor, scheduledAt, reason });
    const populated = await appointment.populate(["patient", "doctor"]);

    // Fire-and-forget booking confirmation (doesn't block the response)
    const dateStr = new Date(scheduledAt).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    });
    notifyPatient({
      patient: populated.patient,
      type: "booking_confirmation",
      textMessage: `Hi ${populated.patient.name}, your appointment with Dr. ${populated.doctor.name} is booked for ${dateStr}.`,
      emailSubject: "Appointment Confirmed",
      appointmentId: appointment._id,
    }).catch((err) => console.error("Booking confirmation failed:", err.message));

    res.status(201).json(populated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/appointments?doctor=&status=&date=
async function getAppointments(req, res) {
  try {
    const { doctor, status, date } = req.query;
    const filter = {};

    if (doctor) filter.doctor = doctor;
    if (status) filter.status = status;
    if (date) {
      const start = new Date(date);
      start.setHours(0, 0, 0, 0);
      const end = new Date(date);
      end.setHours(23, 59, 59, 999);
      filter.scheduledAt = { $gte: start, $lte: end };
    }

    const appointments = await Appointment.find(filter)
      .populate("patient", "name phone email")
      .populate("doctor", "name specialization")
      .sort({ scheduledAt: 1 });

    res.json(appointments);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/appointments/today
async function getTodaysAppointments(req, res) {
  try {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);

    const appointments = await Appointment.find({ scheduledAt: { $gte: start, $lte: end } })
      .populate("patient", "name phone email")
      .populate("doctor", "name specialization")
      .sort({ scheduledAt: 1 });

    res.json(appointments);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// PATCH /api/appointments/:id/status  { status, cancelReason? }
async function updateAppointmentStatus(req, res) {
  try {
    const { status, cancelReason } = req.body;
    const validStatuses = ["scheduled", "confirmed", "completed", "no-show", "cancelled"];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid status value" });
    }

    const update = { status };
    if (status === "completed") update.completedAt = new Date();
    if (status === "cancelled" && cancelReason) update.cancelReason = cancelReason;

    const appointment = await Appointment.findByIdAndUpdate(req.params.id, update, { new: true })
      .populate("patient", "name phone email")
      .populate("doctor", "name specialization");

    if (!appointment) return res.status(404).json({ message: "Appointment not found" });

    res.json(appointment);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/appointments/analytics/no-show-rate?doctor=&from=&to=
async function getNoShowAnalytics(req, res) {
  try {
    const { doctor, from, to } = req.query;
    const match = {};

    if (doctor) match.doctor = new (require("mongoose").Types.ObjectId)(doctor);
    if (from || to) {
      match.scheduledAt = {};
      if (from) match.scheduledAt.$gte = new Date(from);
      if (to) match.scheduledAt.$lte = new Date(to);
    }

    const results = await Appointment.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    const summary = results.reduce((acc, r) => {
      acc[r._id] = r.count;
      return acc;
    }, {});

    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    const noShowRate = total > 0 ? (((summary["no-show"] || 0) / total) * 100).toFixed(1) : "0.0";

    res.json({ summary, total, noShowRatePercent: noShowRate });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

module.exports = {
  createAppointment,
  getAppointments,
  getTodaysAppointments,
  updateAppointmentStatus,
  getNoShowAnalytics,
};
