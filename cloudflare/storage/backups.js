// Cloudflare keeps 30 days of history of this database, so the ERP makes no copies itself. Going back to an earlier
// moment (getBookmarkForTime in the Durable Object) has no command yet.
export const backupStatus = () => ({ at: null, late: false, on: false });
