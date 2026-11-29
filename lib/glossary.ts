/**
 * Jargon decoder: one plain-English line per security term, plus MITRE
 * ATT&CK technique names. No model call; it's a fixed list.
 *
 * Shared by the client (to underline terms) and anything that renders text.
 * Order matters: longer phrases come before the shorter terms they contain
 * ("OAuth consent" before "OAuth", "spear-phishing" before "phishing").
 */

type Entry = { pattern: string; meaning: string; caseSensitive?: boolean };

const TERMS: Entry[] = [
  { pattern: "OAuth consent|OAuth grant|consent prompt|granting OAuth consent", meaning: "The user clicked “Allow” to give a third-party app access to their account data. The app doesn't need their password after that." },
  { pattern: "OAuth", meaning: "The standard that lets an app act on a user's account after the user approves it." },
  { pattern: "Graph API|Microsoft Graph", meaning: "Microsoft's API for reading Microsoft 365 data such as mail, files and calendars." },
  { pattern: "Mail\\.ReadWrite", meaning: "A permission that lets an app read, change and delete everything in the mailbox." },
  { pattern: "offline_access", meaning: "A permission that lets an app keep access after the user signs out, until the grant is revoked." },
  { pattern: "unverified publisher|unverified app|unverified application", meaning: "Microsoft hasn't confirmed who made the app. Common for malicious apps." },
  { pattern: "command and control|command-and-control|C2", meaning: "A server attackers use to send instructions to, and receive data from, infected machines." },
  { pattern: "beaconing|beacons?", meaning: "An infected machine regularly checking in with an attacker's server." },
  { pattern: "EDR", meaning: "Endpoint Detection and Response: security software on laptops and servers that records and blocks suspicious activity." },
  { pattern: "lateral movement", meaning: "An attacker moving from the first compromised machine or account to others." },
  { pattern: "exfiltration|exfiltrated|exfiltrate", meaning: "Data copied out of the company to somewhere the attacker controls." },
  { pattern: "persistent access|persistence", meaning: "A way for the attacker to keep access even after a password reset or reboot." },
  { pattern: "impossible travel", meaning: "Sign-ins from two places too far apart to travel between in the time between them." },
  { pattern: "business email compromise|BEC", meaning: "A scam where an attacker uses a real company mailbox to trick people into paying money or sharing data." },
  { pattern: "inbox rule|mailbox rule|forwarding rule", meaning: "An automatic email rule. Attackers add them to hide or forward messages so the victim doesn't notice." },
  { pattern: "MFA push fatigue|MFA fatigue|MFA push spam|MFA bombing", meaning: "Flooding a user with sign-in approval prompts until they accept one." },
  { pattern: "MFA", meaning: "Multi-factor authentication: a second check, like a phone prompt, on top of the password." },
  { pattern: "credential stuffing", meaning: "Trying username and password pairs leaked from other breaches against company accounts." },
  { pattern: "spear-phishing|spear phishing|spearphishing", meaning: "A phishing message written for one specific person, so it's more convincing." },
  { pattern: "phishing|phish", meaning: "A fake message meant to trick someone into clicking a link, opening a file or giving up credentials." },
  { pattern: "UserReportedPhish", meaning: "A Microsoft 365 event logged when an employee reports an email as phishing." },
  { pattern: "first-seen|first seen", meaning: "It hasn't happened before in the period Sumo compares against (the baseline)." },
  { pattern: "30-day baseline|baseline", meaning: "What's normal for this user or host, learned from their recent history." },
  { pattern: "root cause", meaning: "The event that started the chain, according to Sumo's analysis." },
  { pattern: "insider threat", meaning: "Harm caused by someone inside the company, on purpose or by accident." },
  { pattern: "IOC|indicator of compromise", meaning: "A known-bad clue, such as an IP address, domain or file hash." },
  { pattern: "privilege escalation", meaning: "Gaining higher permissions, such as admin rights." },
  { pattern: "brute force|brute-force", meaning: "Guessing passwords over and over until one works." },
  { pattern: "VPN", meaning: "The encrypted connection employees use to reach the company network from outside." },
  { pattern: "O365|Office 365|Microsoft 365", meaning: "Microsoft's email and productivity suite." },
  { pattern: "Okta", meaning: "The company's sign-in (identity) provider." },
  { pattern: "Proxy", meaning: "The web gateway that logs and filters employees' web traffic.", caseSensitive: true },
  { pattern: "Initial Access", meaning: "MITRE stage: how the attacker first got in, for example phishing.", caseSensitive: true },
  { pattern: "Defense Evasion", meaning: "MITRE stage: hiding from or switching off security tools.", caseSensitive: true },
  { pattern: "Credential Access", meaning: "MITRE stage: stealing passwords, tokens or keys.", caseSensitive: true },
  { pattern: "Collection", meaning: "MITRE stage: gathering the data the attacker wants, such as emails or files.", caseSensitive: true },
  { pattern: "Execution", meaning: "MITRE stage: running the attacker's code on a machine.", caseSensitive: true },
  { pattern: "Discovery", meaning: "MITRE stage: looking around the network to learn what's there.", caseSensitive: true },
];

/** MITRE ATT&CK technique IDs seen in Sumo Insights, plus common ones. */
const TECHNIQUES: Record<string, string> = {
  T1566: "Phishing",
  "T1566.001": "Phishing with a malicious attachment",
  "T1566.002": "Phishing with a malicious link",
  T1078: "Using a valid (stolen) account",
  "T1078.004": "Using a valid cloud account",
  T1114: "Email collection: reading or copying someone's mail",
  "T1114.002": "Remote email collection, e.g. through an API",
  "T1114.003": "Email forwarding rule",
  T1528: "Stealing an application access token",
  "T1550.001": "Using a stolen application access token",
  T1071: "Command and control over normal-looking traffic",
  "T1071.001": "Command and control over web traffic (HTTP/S)",
  "T1071.004": "Command and control over DNS",
  T1059: "Running commands or scripts",
  "T1059.001": "Running PowerShell",
  T1204: "Tricking a user into running something",
  "T1204.001": "User clicked a malicious link",
  "T1204.002": "User opened a malicious file",
  T1110: "Brute-forcing passwords",
  "T1110.003": "Password spraying",
  "T1110.004": "Credential stuffing",
  T1621: "MFA prompt flooding",
  T1133: "Remote access service such as VPN",
  T1098: "Changing an account's permissions or credentials",
  "T1098.003": "Adding cloud roles to an account",
  T1562: "Disabling or weakening security tools",
  T1041: "Sending stolen data over the command-and-control channel",
  T1567: "Sending stolen data to a web service",
  T1105: "Downloading attacker tools onto a machine",
  T1021: "Moving to other machines through remote services",
  T1003: "Dumping passwords from a machine",
  T1053: "Scheduled task for persistence",
  T1547: "Auto-start at boot or logon for persistence",
  T1090: "Hiding traffic through a proxy",
  T1573: "Encrypted command-and-control channel",
};

const TACTICS: Record<string, string> = {
  InitialAccess: "Initial Access",
  Execution: "Execution",
  Persistence: "Persistence",
  PrivilegeEscalation: "Privilege Escalation",
  DefenseEvasion: "Defense Evasion",
  CredentialAccess: "Credential Access",
  Discovery: "Discovery",
  LateralMovement: "Lateral Movement",
  Collection: "Collection",
  CommandAndControl: "Command and Control",
  Exfiltration: "Exfiltration",
  Impact: "Impact",
};

/** MITRE ATT&CK tactic IDs (the stages), as Sumo tags them. */
const TACTIC_IDS: Record<string, string> = {
  TA0043: "Reconnaissance",
  TA0042: "Resource Development",
  TA0001: "Initial Access",
  TA0002: "Execution",
  TA0003: "Persistence",
  TA0004: "Privilege Escalation",
  TA0005: "Defense Evasion",
  TA0006: "Credential Access",
  TA0007: "Discovery",
  TA0008: "Lateral Movement",
  TA0009: "Collection",
  TA0011: "Command and Control",
  TA0010: "Exfiltration",
  TA0040: "Impact",
};

const TACTIC_MEANING: Record<string, string> = {
  Reconnaissance: "researching the target before attacking",
  "Resource Development": "setting up infrastructure, accounts or tools for the attack",
  "Initial Access": "how the attacker first got in, for example phishing",
  Execution: "running the attacker's code on a machine",
  Persistence: "keeping access after a password reset or reboot",
  "Privilege Escalation": "gaining higher permissions, such as admin rights",
  "Defense Evasion": "hiding from or switching off security tools",
  "Credential Access": "stealing passwords, tokens or keys",
  Discovery: "looking around the network to learn what's there",
  "Lateral Movement": "moving from one machine or account to others",
  Collection: "gathering the data the attacker wants, such as emails or files",
  "Command and Control": "talking to the attacker's server to take instructions",
  Exfiltration: "copying data out of the company",
  Impact: "disrupting, destroying or encrypting systems or data",
};

const TECHNIQUE_RE = /\bT\d{4}(?:\.\d{3})?\b/g;

export function techniqueName(id: string): string | null {
  return TECHNIQUES[id] ?? TECHNIQUES[id.split(".")[0]] ?? null;
}

/**
 * A readable chip label and meaning for a Sumo MITRE tag: a tactic ID
 * ("TA0001"), a technique ID ("T1566.002") or a tactic name ("InitialAccess").
 */
export function mitreLabel(tag: string): { label: string; meaning: string } {
  const stage = (name: string) =>
    `MITRE stage: ${name}${TACTIC_MEANING[name] ? ` — ${TACTIC_MEANING[name]}` : ""}.`;
  if (TACTIC_IDS[tag]) return { label: `${tag} · ${TACTIC_IDS[tag]}`, meaning: stage(TACTIC_IDS[tag]) };
  if (/^T\d{4}/.test(tag)) {
    const name = techniqueName(tag);
    return { label: tag, meaning: name ? `MITRE technique: ${name}.` : "A MITRE ATT&CK technique (see attack.mitre.org)." };
  }
  const name = TACTICS[tag] ?? tag.replace(/([a-z])([A-Z])/g, "$1 $2");
  return { label: name, meaning: stage(name) };
}

export type Segment = { text: string; meaning?: string };

const compiled = TERMS.map((t) => ({
  ...t,
  re: new RegExp(`(?<![\\w-])(?:${t.pattern})(?![\\w-])`, t.caseSensitive ? "g" : "gi"),
}));

/**
 * Splits text into plain segments and decoded terms. Each term is marked only
 * the first time it appears, and overlapping matches keep the earlier entry.
 */
export function decode(text: string): Segment[] {
  const hits: { start: number; end: number; meaning: string }[] = [];
  const overlaps = (s: number, e: number) => hits.some((h) => s < h.end && e > h.start);
  const add = (start: number, end: number, meaning: string) => {
    if (!overlaps(start, end)) hits.push({ start, end, meaning });
  };
  for (const t of compiled) {
    t.re.lastIndex = 0;
    for (const m of text.matchAll(t.re)) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      add(m.index, m.index + m[0].length, t.meaning);
      break; // first occurrence only
    }
  }
  const seen = new Set<string>();
  for (const m of text.matchAll(TECHNIQUE_RE)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    const name = techniqueName(m[0]);
    if (name) add(m.index, m.index + m[0].length, `MITRE technique: ${name}.`);
  }
  hits.sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.start > at) out.push({ text: text.slice(at, h.start) });
    out.push({ text: text.slice(h.start, h.end), meaning: h.meaning });
    at = h.end;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
