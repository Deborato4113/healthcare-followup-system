const Doctor = require("../models/Doctor");
const bcrypt = require("bcryptjs");

// GET /api/doctors
async function getDoctors(req, res) {
  try {
    const doctors = await Doctor.find({ active: true }).select("-password").sort({ name: 1 });
    res.json(doctors);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// POST /api/doctors  (admin adds a doctor/staff member without them self-registering)
async function createDoctor(req, res) {
  try {
    const { name, email, password, specialization, role } = req.body;

    const existing = await Doctor.findOne({ email });
    if (existing) return res.status(400).json({ message: "Email already registered" });

    const hashedPassword = await bcrypt.hash(password, 10);

    const doctor = await Doctor.create({
      name,
      email,
      password: hashedPassword,
      specialization,
      role: role || "doctor",
    });

    res.status(201).json({
      _id: doctor._id,
      name: doctor.name,
      email: doctor.email,
      specialization: doctor.specialization,
      role: doctor.role,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

module.exports = { getDoctors, createDoctor };
