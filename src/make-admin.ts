import { randomUUID } from "node:crypto";
import { hashPassword, validNewPassword, validUsername } from "./credentials.ts";
import { db } from "./store.ts";

const username = process.argv[2]?.trim().toLowerCase() ?? "";
const password = process.env.PATHFOLIO_ADMIN_PASSWORD ?? "";
if (!validUsername(username)) {
  console.error("Run npm run admin -- <username>.");
  process.exitCode = 1;
} else if (db.prepare("UPDATE accounts SET role='admin' WHERE email=? AND active=1").run(username).changes) {
  console.log("Admin access enabled for the existing account.");
} else if (validNewPassword(password)) {
  const created = db.prepare("INSERT INTO accounts(id,name,email,password_hash,role) VALUES (?,?,?,?,'admin') ON CONFLICT(email) DO NOTHING")
    .run(randomUUID(), username, username, await hashPassword(password));
  if (created.changes) console.log("Admin account created.");
  else {
    console.error("That username is already in use.");
    process.exitCode = 1;
  }
} else {
  console.error("For a new admin, supply a 10–256 character password in PATHFOLIO_ADMIN_PASSWORD.");
  process.exitCode = 1;
}
