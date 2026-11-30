// Checks or restores an encrypted backup.
//   npm run restore -- backups/backup-20261128-020000.hfbk           check only: decrypts and counts, writes nothing
//   npm run restore -- backups/backup-20261128-020000.hfbk --yes     restore into an EMPTY database
//   npm run restore -- backups/backup-20261128-020000.hfbk --yes --drop   replace the data that is there now
// Needs MONGODB_URI and the BACKUP_KEY the backup was made with. Stop the server while restoring.
require("dotenv").config();
const mongoose = require("mongoose");
const { readBackup, restoreBackup } = require("../utils/backup");

(async () => {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) {
    console.error("Usage: npm run restore -- <backup file> [--yes] [--drop]");
    process.exit(1);
  }
  const passphrase = process.env.BACKUP_KEY;
  try {
    if (!args.includes("--yes")) {
      const { meta } = await readBackup(file, passphrase);
      console.log(`Backup OK. Made ${meta.createdAt}. Contents:`);
      for (const [name, count] of Object.entries(meta.collections)) console.log(`  ${name}: ${count}`);
      console.log("\nNothing was changed. Add --yes to restore it (and --drop to replace existing data).");
      return;
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const { restored } = await restoreBackup({ db: mongoose.connection.db, file, passphrase, drop: args.includes("--drop") });
    console.log("Restored:");
    for (const [name, count] of Object.entries(restored)) console.log(`  ${name}: ${count}`);
    console.log("\nDone. Start the server: it rebuilds the indexes on start.");
  } catch (err) {
    console.error("Restore failed:", err.message);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState) await mongoose.disconnect();
  }
})();
