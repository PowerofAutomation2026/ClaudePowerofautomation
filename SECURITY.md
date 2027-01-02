# Security

## Report a problem
Please do not open a public issue for a security problem. Use **Security > Report a vulnerability** on the GitHub page of this repository (private report).
Say what you did, what happened, and which version (bottom of the app, or `package.json`). Do not send real passwords, keys or staff data.

## What this tool does with data
- It runs in your own Power Platform environment, with the connections of the signed-in admin. There is no server of the authors and no telemetry.
- It holds no key. The default setup needs none.
- Settings, logs and the emergency card stay in the browser of the admin (local storage).
- Passwords in a pasted leak list are deleted in the browser and never kept or sent.

## What leaves your tenant, and when
| When | What is sent | To |
|---|---|---|
| You press **Check for breaches** and confirm | each email address you typed | XposedOrNot (api.xposedornot.com) |
| You press **Check domain in malware logs**, or the alert flow runs | your domain name | Hudson Rock (cavalier.hudsonrock.com) |
| You press **Find lookalike websites**, or the alert flow runs | lookalike names made from your domain | Google Public DNS (dns.google), rdap.org |
| **Supplier shock**, and the alert flow | nothing about you: a public list is downloaded | Have I Been Pwned (haveibeenpwned.com) |
| The alert flow | nothing about you: public lists are downloaded. Your brand name is sent as a search word | CISA, NVD, Google News |

The custom connector "Blast Map Free Checks" can only call these fixed addresses. It takes an email address, a domain or website names, checks their form, and cannot be used to call any other address.

## Limits
This is a helper for admins, not a security product with a guarantee. "No hit" never proves that nothing happened. See `LICENSE`: no warranty.
