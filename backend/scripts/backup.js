// Makes an encrypted backup of the whole database.
//   npm run backup
// Needs MONGODB_URI, BACKUP_KEY (a passphrase of 16+ characters; keep it safe - without it a backup cannot be
// restored) and optionally BACKUP_DIR (default ./backups) and BACKUP_KEEP (default 14).
require("dotenv").config();
const mongoose = require("mongoose");
const { createBackup, pruneBackups } = require("../utils/backup");

(async () => {
  const dir = process.env.BACKUP_DIR || "./backups";
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    const { file, collections, bytes } = await createBackup({ db: mongoose.connection.db, dir, passphrase: process.env.BACKUP_KEY });
    const total = Object.values(collections).reduce((s, n) => s + n, 0);
    console.log(`Backup written: ${file} (${(bytes / 1024).toFixed(1)} KB, ${total} records in ${Object.keys(collections).length} collections)`);
    const removed = await pruneBackups(dir, parseInt(process.env.BACKUP_KEEP, 10) || 14);
    if (removed.length) console.log(`Removed ${removed.length} older backup(s)`);
    process.exitCode = 0;
  } catch (err) {
    console.error("Backup failed:", err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
