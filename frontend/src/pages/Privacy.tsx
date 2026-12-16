import { Link } from 'react-router-dom';
import { ThemeToggle } from '../lib/theme';
import { BackButton } from '../lib/nav';

/** Public privacy policy (no login, no API calls). */
export default function Privacy() {
  return (
    <div className="min-h-screen bg-surface p-4 sm:p-8">
      <div className="max-w-2xl mx-auto flex items-center justify-between gap-3 mb-3"><BackButton fallback="/" /><ThemeToggle showLabel className="flex items-center gap-2 text-sm text-muted hover:text-ink cursor-pointer rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary/40" /></div>
      <main className="card max-w-2xl mx-auto p-6 sm:p-8 space-y-4 text-sm leading-relaxed">
        <h1 className="text-2xl font-bold text-primary">Privacy Policy - APS Quotation</h1>
        <p>APS Quotation is a private internal tool used by APS Fabrication to prepare quotations. Only people with the password can use it.</p>
        <h2 className="font-semibold text-primary text-base">What is stored</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Quotation data (customer, project, items, prices and notes) is stored in a private database.</li>
          <li>Quotation PDFs and pictures are stored in the owner's own Google Drive. The app uses only the Google Drive <i>drive.file</i> permission, which gives it access only to the files this app created. It cannot see any other files in that Drive.</li>
        </ul>
        <h2 className="font-semibold text-primary text-base">What is not done</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Data is not sold, shared or published.</li>
          <li>The app uses no advertising and no analytics.</li>
        </ul>
        <h2 className="font-semibold text-primary text-base">Contact</h2>
        <p>Questions about this policy: <a className="text-secondary underline" href="mailto:pc.techsolutionstech@gmail.com">pc.techsolutionstech@gmail.com</a></p>
        <p className="pt-2"><Link to="/" className="text-secondary underline">Back to APS Quotation</Link></p>
      </main>
    </div>);
}
