/** Plain-language notes for the "Explain this request" teaching mode. Deterministic; no AI. */
export const HEADER_NOTES: Record<string, string> = {
  authorization: 'Proves who is calling. "Bearer" carries a token (often a JWT); "Basic" carries a username and password. Masked here.',
  cookie: 'Cookies the browser sends back automatically. Session cookies identify the user; masked here.',
  'set-cookie': 'The server asks the browser to store a cookie. Flags matter: HttpOnly (no JavaScript access), Secure (HTTPS only), SameSite (limits cross-site sending).',
  'content-type': 'What the body is (JSON, HTML, form). A mismatch between what is declared and what is parsed can cause bugs.',
  'content-security-policy': 'Allow-list for scripts, styles and connections. A strict CSP limits what injected code can do.',
  'strict-transport-security': 'HSTS: the browser will only use HTTPS for this site for the given time.',
  'x-frame-options': 'Whether other sites may embed this page in a frame. DENY or SAMEORIGIN prevent clickjacking.',
  'x-content-type-options': '"nosniff" stops the browser from guessing a different content type than declared.',
  'referrer-policy': 'How much of the current URL is sent to other sites when following links.',
  'access-control-allow-origin': 'CORS: which other websites may read this response from a browser. "*" means any; a reflected origin can be risky.',
  'access-control-allow-credentials': 'CORS: whether cross-site reads may include cookies. Dangerous together with a permissive origin.',
  origin: 'The site that started this request. Servers use it for CORS and CSRF decisions.',
  referer: 'The page the request came from (the header name is misspelled in the standard).',
  'user-agent': 'The client software. Easy to fake; never a security control.',
  host: 'Which site on the server is meant. Some bugs come from trusting it for links or redirects.',
  'x-forwarded-for': 'Client IP added by proxies. Easy to forge if the server trusts it directly.',
  'x-api-key': 'An API key identifying the caller. Masked here.',
  'x-csrf-token': 'Anti-CSRF token: proves the request came from the site\'s own page. Masked here.',
  server: 'Server software. Version numbers help attackers look up known vulnerabilities.',
  'x-powered-by': 'Framework or language behind the server. Usually safe to remove.',
  'cache-control': 'Whether responses may be stored. Private data should say no-store.',
  location: 'Where a redirect sends the browser. Open redirects happen when this follows user input.',
  'www-authenticate': 'The server asks for credentials and says which scheme it expects.',
};

export const explainHeader = (name: string) => HEADER_NOTES[name.toLowerCase()];
