import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Backdrop, Logo } from '../components/Backdrop';

export function AuthLayout({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen">
      <Backdrop />
      <div className="mx-auto flex min-h-screen max-w-[1100px] flex-col px-4 py-8 sm:py-12">
        <Link to="/" aria-label="AI SUPER CRM home" className="mb-8 flex w-fit items-center gap-3"><Logo size={44} /><span className="text-lg font-bold tracking-tight">AI SUPER CRM</span></Link>
        <div className={wide ? 'w-full' : 'mx-auto w-full max-w-md'}>{children}</div>
        <p className="mt-10 text-center text-xs faint">One Platform. Complete Business Management.</p>
      </div>
    </div>
  );
}
