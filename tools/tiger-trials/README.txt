TIGER | Partner trials for fictional data only
Windows Server with Node.js 24+ and the original Tiger HTTPS gateway.
Use the same Windows account as Start-Tiger-Web.cmd. This is a demo,
not a clinical deployment. No additional Azure ports or DNS changes.

1. Extract to C:\Rubyapps\TigerTrials, separate from Tiger and TigerHTTPS.
   Keep the original Tiger running. Use one administrator at a time.
2. Run Manage-Tiger-Trials.cmd. Enter N, a unique client name, and the
   last active calendar date in UTC (YYYY-MM-DD). The client receives
   a new tenant UUID, facility UUID, and isolated, initially empty database.
   Save the three generated logins in a password manager before closing
   this window. Passwords appear only once. Never share your own account.
3. Run Start-Tiger-Trials.cmd and wait for "Tiger trials ready".
   Leave it open. Stop only the existing HTTPS gateway with Ctrl+C.
   Run C:\Rubyapps\TigerHTTPS\Start-Tiger-Web.cmd again. Repeat this
   gateway restart after each NEW client. The original users keep their
   current passwords. After a reboot start Tiger, trials and HTTPS.
4. Visit your existing HTTPS address in a private browser window.
   Example https://tiger-maverick.eastus.cloudapp.azure.com
   Use the full generated username and password. Verify client name,
   expiry and role in the header. Close ALL private windows to clear
   browser credentials before testing another role, or use separate
   browser profiles. Do not use a shared browser profile.
   Operator registers instruments and runs workflows. Reviewer performs
   inspections and reviews. Auditor is the read-only viewer.
   All three share this client's data. Enter fictional examples as the
   operator first so the other roles have records to review.
5. Reopen Manage-Tiger-Trials.cmd for status and tenant IDs. Enter the
   client number, then operator, reviewer, auditor or all. Enter D to
   set a new end date, C to cancel, R to reactivate with a date. Type
   YES to confirm. D can extend an expired account, but never restores a
   cancelled account. Changes apply on the next server request. Reload
   the page after a change. No gateway restart needed. Expiry is midnight
   UTC at the start of the day after the entered date.
   A cancelled or expired user may still pass the browser password check
   but gets HTTP 403 from Tiger. Already displayed or downloaded data
   cannot be recalled. Reactivation reuses the original password.
   If a password is compromised, cancel the account and do not reactivate.
6. Server files are under %LOCALAPPDATA%\TigerWeb. Keep that directory
   private. Back up the entire folder with services stopped. Revocation
   retains data. Never delete the trials folder to reset access.
   For rollback, stop the HTTPS gateway, restore the Caddyfile.before-
   <first tenant UUID> backup as Caddyfile and restart the gateway.
   This removes all later gateway changes as well. Stop trials afterwards.
   Ports 9553 and 9554 must remain loopback-only. Only HTTPS uses 443.
