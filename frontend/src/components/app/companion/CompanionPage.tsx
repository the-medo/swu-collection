import { Link, useLocation } from '@tanstack/react-router';
import { useLayoutEffect, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import {
  ArrowRight,
  ArrowUpRight,
  Chrome,
  Globe,
  Gamepad2,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import { useCompanionReady } from '@/hooks/useCompanionReady';
import { useSession } from '@/lib/auth-client';
import SignIn from '@/components/app/auth/SignIn';
import { Button } from '@/components/ui/button';
import { PortalThemeProvider } from '@/components/ui/portal-theme';
import emblem from '@/assets/logo-dark-theme.svg';
import { CompanionGuide } from './CompanionGuide';
import { CompanionActivity } from './CompanionActivity';
import { CompanionScreenshots, PopupPreview } from './CompanionScreenshots';
import { companionListing } from './links';
import '../mcp/guide/guide.css';
import './companion.css';

const sections = { '': 'Overview', help: 'Help', privacy: 'Privacy', contact: 'Contact' };

const firefox = /Firefox\//.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
// Only advertise a real Mozilla listing after the first signed release.
const listing = import.meta.env.VITE_COMPANION_FIREFOX_LISTING;
const firefoxListing =
  /^https:\/\/addons\.mozilla\.org\/(?:[\w-]+\/)?firefox\/addon\/[\w.-]+\/?$/.test(listing)
    ? listing
    : undefined;

function Install() {
  if (firefox && firefoxListing)
    return (
      <Button asChild className="cp-action">
        <a href={firefoxListing} target="_blank" rel="noreferrer">
          <Globe /> Add to Firefox <ArrowUpRight />
        </a>
      </Button>
    );
  return (
    <Button asChild className="cp-action">
      <a href={companionListing} target="_blank" rel="noreferrer">
        <Chrome /> Add to Chrome <ArrowUpRight />
      </a>
    </Button>
  );
}

function Overview() {
  const installed = useCompanionReady();
  const session = useSession();
  const owner = installed && session.data?.user.id;
  return (
    <>
      <section className="cp-showcase">
        <div>
          <p className="cp-eyebrow">
            {installed ? 'Companion installed' : firefox ? 'Firefox extension' : 'Chrome extension'}
          </p>
          <h2>
            Your decks, <br />
            your team, <br />
            <em>on Karabast</em>
          </h2>
          <p>
            Pick a SWUBase deck in the lobby, invite a teammate and replay the match round by round.
          </p>
          {firefox && !installed && !firefoxListing && (
            <p>
              Companion for desktop Firefox is in testing. It isn’t available on Mozilla Add-ons
              yet.
            </p>
          )}
          <div className="my-6 flex flex-wrap items-center gap-5">
            {!installed && firefox && !firefoxListing ? (
              <a className="cp-inline" href={companionListing} rel="noreferrer">
                Chrome Web Store <ArrowUpRight size={16} />
              </a>
            ) : !installed ? (
              <Install />
            ) : owner ? (
              <Button asChild className="cp-action">
                <a href="https://karabast.net/" target="_blank" rel="noreferrer">
                  <Gamepad2 />
                  Open Karabast
                  <ArrowUpRight />
                </a>
              </Button>
            ) : (
              <SignIn
                trigger={
                  <Button className="cp-action">
                    <LogIn />
                    {session.isPending ? 'Checking your account…' : 'Sign in to SWUBase'}
                  </Button>
                }
              />
            )}
            <Link to="/companion" hash="help" className="cp-inline">
              Setup guide <ArrowRight size={16} />
            </Link>
          </div>
          <Link
            to="/companion"
            hash="privacy"
            className="inline-flex items-center gap-2 text-sm text-[#c1d9bf] hover:underline"
          >
            <ShieldCheck size={16} />
            What does Companion save?
          </Link>
        </div>
        <PopupPreview />
      </section>
      {owner ? <CompanionActivity key={owner} owner={owner} /> : <CompanionScreenshots />}
    </>
  );
}

export default function CompanionPage() {
  const hash = useLocation({ select: location => location.hash });
  const section = hash === 'privacy' || hash === 'help' || hash === 'contact' ? hash : '';
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    container.current?.scrollIntoView({ block: 'start' });
  }, [section]);
  return (
    <PortalThemeProvider value="mcp-guide">
      <Helmet
        title={
          'SWUBASE Companion | ' +
          (section ? sections[section] : 'Your decks, your team, on Karabast')
        }
      />
      <div
        ref={container}
        className="mcp-guide cp-page @container mx-auto w-full max-w-[1500px] scroll-mt-2 pb-5 @3xl/main-body:px-2"
      >
        <header className="cp-top">
          <h1 className="cp-brand">
            <img alt="" src={emblem} />
            <span>
              SWU<b>BASE</b>
            </span>{' '}
            <strong>Companion</strong>
          </h1>
          <nav aria-label="Companion" className="cp-links">
            {Object.entries(sections).map(([id, label]) => (
              <Link
                key={id}
                to="/companion"
                hash={id || undefined}
                hashScrollIntoView={false}
                activeOptions={{ includeHash: true }}
              >
                {label}
              </Link>
            ))}
          </nav>
          {section && (!firefox || firefoxListing) && <Install />}
        </header>
        {section ? (
          <div className="cp-doc mcp-panel">
            <CompanionGuide origin={window.location.origin} section={section} firefox={firefox} />
          </div>
        ) : (
          <Overview />
        )}
      </div>
    </PortalThemeProvider>
  );
}
