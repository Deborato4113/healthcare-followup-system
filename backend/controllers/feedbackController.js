const mongoose = require("mongoose");
const Feedback = require("../models/Feedback");
const { HttpError, isObjectId, handleError } = require("../utils/http");
const { dayRange } = require("../utils/time");

// GET /api/feedback?doctor=&from=YYYY-MM-DD&to=YYYY-MM-DD&limit=
// Ratings summary (overall, per doctor, per star) plus the latest comments.
async function getFeedback(req, res) {
  try {
    const { doctor, from, to } = req.query;
    const match = { clinic: new mongoose.Types.ObjectId(String(req.clinicId)) };

    if (doctor !== undefined) {
      if (!isObjectId(doctor)) throw new HttpError(400, "Invalid doctor");
      match.doctor = new mongoose.Types.ObjectId(doctor);
    }
    if (from !== undefined || to !== undefined) {
      match.createdAt = {};
      if (from !== undefined) {
        const r = dayRange(from, req.clinic.timezone);
        if (!r) throw new HttpError(400, "Invalid 'from' date");
        match.createdAt.$gte = r.start;
      }
      if (to !== undefined) {
        const r = dayRange(to, req.clinic.timezone);
        if (!r) throw new HttpError(400, "Invalid 'to' date");
        match.createdAt.$lte = r.end;
      }
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);

    const [overall, byDoctor, byRating, items] = await Promise.all([
      Feedback.aggregate([{ $match: match }, { $group: { _id: null, count: { $sum: 1 }, average: { $avg: "$rating" } } }]),
      Feedback.aggregate([
        { $match: match },
        { $group: { _id: "$doctor", count: { $sum: 1 }, average: { $avg: "$rating" } } },
        { $lookup: { from: "doctors", localField: "_id", foreignField: "_id", as: "doctor" } },
        { $project: { count: 1, average: 1, name: { $arrayElemAt: ["$doctor.name", 0] } } },
        { $sort: { count: -1 } },
      ]),
      Feedback.aggregate([{ $match: match }, { $group: { _id: "$rating", count: { $sum: 1 } } }]),
      Feedback.find(match)
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate("patient", "name")
        .populate("doctor", "name")
        .lean(),
    ]);

    const stars = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const r of byRating) stars[r._id] = r.count;

    res.json({
      summary: {
        count: overall[0]?.count || 0,
        average: overall[0] ? Number(overall[0].average.toFixed(2)) : 0,
        stars,
        doctors: byDoctor.map((d) => ({ doctor: d._id, name: d.name, count: d.count, average: Number(d.average.toFixed(2)) })),
      },
      items,
    });
  } catch (err) {
    handleError(res, err);
  }
}

module.exports = { getFeedback };
