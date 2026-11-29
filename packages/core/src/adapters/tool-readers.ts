import {
  looksLikeAmass, looksLikeDirsearch, looksLikeGowitness, looksLikeMasscan, looksLikeNaabu, looksLikeNpmAudit, looksLikeOsv, looksLikeRetire, looksLikeTrivy, looksLikeSslyze, looksLikeWafw00f, looksLikeWhatweb, looksLikeWpscan,
  parseAmass, parseDirsearch, parseGowitness, parseMasscan, parseNaabu, parseNpmAudit, parseOsv, parseRetire, parseTrivy, parseSslyze, parseWafw00f, parseWhatweb, parseWpscan,
} from './tools-extra.ts';
import {
  looksLikeArjun, looksLikeDalfox, looksLikeDnsx, looksLikeGitleaks, looksLikeGraphqlSchema, looksLikeKiterunner,
  looksLikeNikto, looksLikeNmap, looksLikeSarif, looksLikeSubfinder, looksLikeTestssl, looksLikeTrufflehog, looksLikeX8,
  parseArjun, parseDalfox, parseDnsx, parseGitleaks, parseGraphqlSchema, parseKiterunner, parseNikto, parseNmap,
  parseSarif, parseSubfinder, parseTestssl, parseTrufflehog, parseX8,
} from './tools-more.ts';
import {
  looksLikeFeroxbuster, looksLikeFfuf, looksLikeHttpx, looksLikeKatana, looksLikeNuclei, looksLikeZap,
  parseFeroxbuster, parseFfuf, parseHttpx, parseKatana, parseNuclei, parseZap,
  type ToolId, type ToolResults,
} from './tools.ts';

import { looksLikeInteractsh, parseInteractsh } from './oast.ts';
import { looksLikeCheckovJson, looksLikeKicsJson, looksLikeProwler, looksLikeScoutSuite, looksLikeTfsecJson, parseCheckovJson, parseKicsJson, parseProwler, parseScoutSuite, parseTfsecJson } from './tools-cloud.ts';
import { looksLikeJmeter, looksLikeK6, looksLikeSqlmap, parseJmeter, parseK6, parseSqlmap } from './tools-qa.ts';
import { looksLikeAcunetix, looksLikeBurpIssues, looksLikeNessus, parseAcunetix, parseBurpIssues, parseNessus } from './scanners.ts';

export interface ToolReader {
  id: ToolId;
  label: string;
  /** What the reader produces, shown in the import page and Help. */
  gives: string;
  detect: (t: string) => boolean;
  parse: (t: string) => ToolResults;
}

/** Most specific first: the first reader whose detector matches wins. */
export const TOOL_READERS: readonly ToolReader[] = [
  { id: 'burp-issues', label: 'Burp Scanner issues (Report issues → XML)', gives: 'traffic + findings', detect: looksLikeBurpIssues, parse: parseBurpIssues },
  { id: 'acunetix', label: 'Acunetix (XML export)', gives: 'traffic + findings', detect: looksLikeAcunetix, parse: parseAcunetix },
  { id: 'nessus', label: 'Nessus (.nessus, web checks only)', gives: 'findings', detect: looksLikeNessus, parse: parseNessus },
  { id: 'interactsh', label: 'interactsh-client callbacks (JSON)', gives: 'out-of-band callbacks', detect: looksLikeInteractsh, parse: parseInteractsh },
  { id: 'sarif', label: 'SARIF (Semgrep, CodeQL, Trivy, gitleaks, Bandit…)', gives: 'code leads', detect: looksLikeSarif, parse: parseSarif },
  { id: 'nuclei', label: 'nuclei results (JSON lines or JSON export)', gives: 'traffic + findings', detect: looksLikeNuclei, parse: parseNuclei },
  { id: 'zap', label: 'OWASP ZAP report (JSON)', gives: 'traffic + findings', detect: looksLikeZap, parse: parseZap },
  { id: 'ffuf', label: 'ffuf report (JSON)', gives: 'traffic', detect: looksLikeFfuf, parse: parseFfuf },
  { id: 'dirsearch', label: 'dirsearch (--format json)', gives: 'traffic', detect: looksLikeDirsearch, parse: parseDirsearch },
  { id: 'wpscan', label: 'WPScan (--format json)', gives: 'findings + leads', detect: looksLikeWpscan, parse: parseWpscan },
  { id: 'whatweb', label: 'WhatWeb (--log-json)', gives: 'traffic + technology leads', detect: looksLikeWhatweb, parse: parseWhatweb },
  { id: 'retire', label: 'retire.js (--outputformat json)', gives: 'library leads', detect: looksLikeRetire, parse: parseRetire },
  { id: 'wafw00f', label: 'wafw00f (-o file.json)', gives: 'firewall leads', detect: looksLikeWafw00f, parse: parseWafw00f },
  { id: 'katana', label: 'katana crawl results (JSON lines)', gives: 'traffic', detect: looksLikeKatana, parse: parseKatana },
  { id: 'feroxbuster', label: 'feroxbuster results (--json)', gives: 'traffic', detect: looksLikeFeroxbuster, parse: parseFeroxbuster },
  { id: 'trufflehog', label: 'trufflehog (--json)', gives: 'secret leads (fingerprints only)', detect: looksLikeTrufflehog, parse: parseTrufflehog },
  { id: 'gitleaks', label: 'gitleaks report (JSON)', gives: 'secret leads (fingerprints only)', detect: looksLikeGitleaks, parse: parseGitleaks },
  { id: 'dalfox', label: 'dalfox (--format json)', gives: 'traffic + findings', detect: looksLikeDalfox, parse: parseDalfox },
  { id: 'nikto', label: 'Nikto (-Format json)', gives: 'traffic + findings', detect: looksLikeNikto, parse: parseNikto },
  { id: 'testssl', label: 'testssl.sh (--jsonfile)', gives: 'TLS leads', detect: looksLikeTestssl, parse: parseTestssl },
  { id: 'x8', label: 'x8 (-O json)', gives: 'parameter leads', detect: looksLikeX8, parse: parseX8 },
  { id: 'arjun', label: 'Arjun (-oJ)', gives: 'parameter leads', detect: looksLikeArjun, parse: parseArjun },
  { id: 'graphql', label: 'GraphQL introspection result (JSON)', gives: 'operation leads', detect: looksLikeGraphqlSchema, parse: parseGraphqlSchema },
  { id: 'subfinder', label: 'subfinder (-oJ)', gives: 'host leads', detect: looksLikeSubfinder, parse: parseSubfinder },
  { id: 'dnsx', label: 'dnsx (-json)', gives: 'host leads', detect: looksLikeDnsx, parse: parseDnsx },
  { id: 'httpx', label: 'httpx results (JSON lines)', gives: 'traffic', detect: looksLikeHttpx, parse: parseHttpx },
  { id: 'nmap', label: 'nmap XML (-oX)', gives: 'service leads', detect: looksLikeNmap, parse: parseNmap },
  { id: 'naabu', label: 'naabu (-json)', gives: 'service leads', detect: looksLikeNaabu, parse: parseNaabu },
  { id: 'masscan', label: 'masscan (-oJ)', gives: 'service leads', detect: looksLikeMasscan, parse: parseMasscan },
  { id: 'sslyze', label: 'sslyze (--json_out)', gives: 'TLS leads', detect: looksLikeSslyze, parse: parseSslyze },
  { id: 'gowitness', label: 'gowitness (--write-jsonl)', gives: 'traffic + screenshot leads', detect: looksLikeGowitness, parse: parseGowitness },
  { id: 'npm-audit', label: 'npm audit (--json)', gives: 'dependency leads', detect: looksLikeNpmAudit, parse: parseNpmAudit },
  { id: 'osv-scanner', label: 'osv-scanner (--format json)', gives: 'dependency leads', detect: looksLikeOsv, parse: parseOsv },
  { id: 'trivy', label: 'Trivy (JSON: fs, image, repo, config)', gives: 'code leads', detect: looksLikeTrivy, parse: parseTrivy },
  { id: 'checkov', label: 'Checkov (-o json; -o sarif works too)', gives: 'code leads', detect: looksLikeCheckovJson, parse: parseCheckovJson },
  { id: 'kics', label: 'KICS (--report-formats json; sarif works too)', gives: 'code leads', detect: looksLikeKicsJson, parse: parseKicsJson },
  { id: 'tfsec', label: 'tfsec (--format json; sarif works too)', gives: 'code leads', detect: looksLikeTfsecJson, parse: parseTfsecJson },
  { id: 'scoutsuite', label: 'ScoutSuite (scoutsuite_results_*.js)', gives: 'cloud account leads', detect: looksLikeScoutSuite, parse: parseScoutSuite },
  { id: 'prowler', label: 'Prowler (-M json-ocsf)', gives: 'cloud account leads', detect: looksLikeProwler, parse: parseProwler },
  { id: 'jmeter', label: 'JMeter results (.jtl, CSV)', gives: 'traffic with response times', detect: looksLikeJmeter, parse: parseJmeter },
  { id: 'k6', label: 'k6 (--out json)', gives: 'traffic with response times', detect: looksLikeK6, parse: parseK6 },
  { id: 'sqlmap', label: 'sqlmap results (CSV)', gives: 'findings to confirm', detect: looksLikeSqlmap, parse: parseSqlmap },
  { id: 'amass', label: 'Amass (text output)', gives: 'host leads', detect: looksLikeAmass, parse: parseAmass },
  { id: 'kiterunner', label: 'Kiterunner (text output)', gives: 'traffic', detect: looksLikeKiterunner, parse: parseKiterunner },
];
