Tiger Windows demo only. Use fictional data. Anyone with this password
can use the demo roles. Do not share it. Use private browsing and close
all private windows when finished to clear remembered HTTP credentials.

1. In Azure open Ruby-Dev-01 > Overview > public IP > Configuration.
Set a unique DNS name label, save and copy the complete DNS name.
2. In VM Networking > Network settings add inbound TCP 443 (HTTPS).
Source My IP limits access to your current internet connection.
Any permits public access to the password prompt from other networks.
Keep 9553 closed and Remote Desktop restricted to your IP.
3. On the VM download the ZIP. Check Properties > Unblock if offered
before extracting. Start Tiger normally. Run Start-Tiger-Web.cmd,
enter the full DNS name only, save the generated password and approve
the Windows firewall prompt. Requires GitHub access for Caddy 2.11.9.
Wait for certificate issuance. Never bypass browser certificate errors.
4. Open https:// followed by your DNS name. User peter.
Keep both windows running. Disconnect RDP without signing out.
After restart, run Tiger and Start-Tiger-Web.cmd again as the same user.
To stop web access press Ctrl+C in the gateway window and remove
the Azure inbound HTTPS rule. To change password or DNS while stopped,
rename %LOCALAPPDATA%\TigerWeb\Caddyfile then run the launcher again.
The gateway uses Caddy under Apache 2.0. Update Caddy for security fixes.
