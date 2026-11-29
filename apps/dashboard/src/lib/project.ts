/**
 * Where the project lives. Filled in when the repository is published
 * (release step S10); until then the app names the place without a link.
 */
export const REPO_URL: string | null = null;
export const issueUrl = (template: 'bug.yml' | 'install.yml' | 'setup.yml') => (REPO_URL ? `${REPO_URL}/issues/new?template=${template}` : null);
