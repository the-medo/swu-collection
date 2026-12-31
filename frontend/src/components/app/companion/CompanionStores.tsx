import { ArrowUpRight, Monitor } from 'lucide-react';
import braveLogo from '@/assets/browsers/brave.svg';
import chromeLogo from '@/assets/browsers/chrome.svg';
import edgeLogo from '@/assets/browsers/edge.png';
import firefoxLogo from '@/assets/browsers/firefox.svg';
import operaLogo from '@/assets/browsers/opera.png';
import safariLogo from '@/assets/browsers/safari.png';
import vivaldiLogo from '@/assets/browsers/vivaldi.png';
import { Button } from '@/components/ui/button';
import { install } from './companionBrowser';
import { companionListing } from './links';

const { isFirefox, firefoxListing, message } = install;

function BrowserLogo({ src }: { src: string }) {
  return <img src={src} alt="" className="size-5 shrink-0 object-contain" />;
}

const otherBrowsers = [
  { name: 'Edge', logo: edgeLogo },
  { name: 'Brave', logo: braveLogo },
  { name: 'Opera', logo: operaLogo },
  { name: 'Vivaldi', logo: vivaldiLogo },
];

const chrome = {
  href: companionListing,
  name: 'Chrome Web Store',
  action: 'Install from Chrome Web Store',
  logo: chromeLogo,
};
const firefox = {
  href: firefoxListing,
  name: 'Mozilla Add-ons',
  action: 'Add to Firefox',
  logo: firefoxLogo,
};
const primary =
  install.primary === 'chrome' ? chrome : install.primary === 'firefox' ? firefox : undefined;

export function InstallButton() {
  if (!primary) return null;
  return (
    <Button asChild className="cp-action">
      <a href={primary.href} target="_blank" rel="noreferrer">
        <BrowserLogo src={primary.logo} /> {primary.action} <ArrowUpRight />
      </a>
    </Button>
  );
}

export function CompanionStores({
  installed = false,
  guide = false,
}: {
  installed?: boolean;
  guide?: boolean;
}) {
  const noticeLogo = install.isSafari
    ? safariLogo
    : isFirefox && !firefoxListing
      ? firefoxLogo
      : undefined;
  return (
    <div className="cp-stores">
      {!installed && message && (
        <p className="cp-compatibility">
          {noticeLogo ? <BrowserLogo src={noticeLogo} /> : <Monitor size={18} />}
          {message}
        </p>
      )}
      <div className="cp-store-links">
        {!installed && <InstallButton />}
        {[chrome, firefox].map(store => {
          if (!installed && store === primary) return null;
          if (!store.href)
            return !installed && isFirefox ? null : (
              <span className="cp-pending" key={store.name}>
                <BrowserLogo src={firefoxLogo} /> Firefox in review
              </span>
            );
          return (
            <a
              key={store.name}
              href={store.href}
              className="cp-inline"
              target="_blank"
              rel="noreferrer"
            >
              <BrowserLogo src={store.logo} /> {store.name} <ArrowUpRight size={15} />
            </a>
          );
        })}
      </div>
      {guide && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="text-muted-foreground">Use the Chrome Web Store in</span>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-2 @min-[365px]:flex @min-[365px]:flex-wrap">
            {otherBrowsers.map(({ name, logo }) => (
              <li key={name} className="flex items-center gap-1.5">
                <BrowserLogo src={logo} /> {name}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
