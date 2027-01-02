# Third parties

This tool is MIT licensed (see `LICENSE`). It uses the services and packages below. Their terms are theirs and can change: read them before you rely on a service for your company.
"Checked" says how the terms were checked when v1.20.0 was written (January 2027).

## Data sources used without a key
| Source | Used for | Terms and attribution | Checked |
|---|---|---|---|
| Have I Been Pwned, public list of breaches (`haveibeenpwned.com/api/v3/breaches`) | supplier shock, alert flow, Dashboard | Breach data is licensed CC BY 4.0: name the source. The app and the emails do. The list of breaches needs no key; searching by email or domain does (optional extra). | from public client documentation; the official API page could not be opened from the build machine |
| XposedOrNot (`api.xposedornot.com`) | **Check for breaches**, by hand, at most 10 addresses per run | No key. Its own text: "The free API above is for personal and low-volume use, and it stays free." Limits per IP address: 2 per second, 25 per hour, 100 per day. For regular checks of all staff use one of its paid plans. The app says this before the first check. Not used in the scheduled flow. | official source code and README on GitHub |
| Hudson Rock Cavalier, free statistics (`cavalier.hudsonrock.com`) | malware-log counts for a domain | Free public tool of the company; no written terms for this address were found. Counts only. | not verified |
| Google Public DNS (`dns.google`) | lookalike websites | Google APIs Terms of Service. | search summary only |
| rdap.org | who registered a website | Public redirect service for registry data. | not verified |
| CISA Known Exploited Vulnerabilities | Dashboard | CC0 1.0. Using it does not mean CISA or DHS endorse this tool. | licence file on GitHub |
| NVD (nvd.nist.gov) | Dashboard | This product uses data from the NVD API but is not endorsed or certified by the NVD. Without a key: 5 requests in 30 seconds. | search summary only |
| Google News RSS | news about your brand and about Azure, AWS and AI services | Only old terms were found ("personal, non-commercial" for feeds). Turn the brand names off if your company does not accept that. | not verified |

## Left out because of their terms
- **ransomware.live**: its terms allow commercial use only with written approval. It is off by default and no longer used by the Copilot Studio connector. `gangTracker` in the flow settings turns it on for those who have that approval.
- **Reddit search feeds**: removed.

## Optional extras with your own key (not needed, not set up by default)
Have I Been Pwned API key (email and domain search), Brave Search API, ipapi.is. Their terms apply to your key.

## npm packages
| Package | Licence |
|---|---|
| react, react-dom | MIT |
| vite, @vitejs/plugin-react, esbuild | MIT |
| typescript | Apache-2.0 |
| @microsoft/power-apps | Microsoft's own licence: see the LICENSE file inside the package. It is not MIT and is not covered by the licence of this tool. |

## Map
The world map in `src/world.ts` was generated from Natural Earth (public domain) through world-atlas (ISC).

## Microsoft
Power Apps, Power Automate, Copilot Studio, Microsoft Entra and Microsoft 365 are products of Microsoft. This tool is not made or endorsed by Microsoft. Their licences still apply: see README.
