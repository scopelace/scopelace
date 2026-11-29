import { FileUp, FlaskConical, PlugZap } from 'lucide-react';
import { Link, useParams } from 'react-router';

/**
 * The three ways traffic gets into a program, as buttons for every page that
 * is empty because nothing was captured yet.
 */
export function GetStarted() {
  const { programId = '' } = useParams();
  const btn = 'flex items-center gap-1.5 rounded-md border border-line bg-raised px-3 py-1.5 text-sm text-ink hover:border-accent';
  return (
    <div className="flex flex-wrap justify-center gap-2" aria-label="Get traffic in">
      <Link to={`/p/${programId}/import`} className={btn}><FileUp className="h-4 w-4 text-accent" aria-hidden /> Import a file</Link>
      <Link to={`/p/${programId}/import#live`} className={btn}><PlugZap className="h-4 w-4 text-accent" aria-hidden /> Connect your proxy</Link>
      <Link to="/new" className={btn}><FlaskConical className="h-4 w-4 text-accent" aria-hidden /> Load a demo lab</Link>
    </div>
  );
}
