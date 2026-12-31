import { ArrowUpRight, Chrome, Monitor } from 'lucide-react';
import firefoxLogo from '@/assets/firefox.svg';
import { Button } from '@/components/ui/button';
import { install } from './companionBrowser';
import { companionListing } from './links';

const { isFirefox, firefoxListing, message } = install;

// Official artwork from https://www.firefox.com/media/img/logos/firefox/firefox-logo.svg
function FirefoxLogo() {
  return <img src={firefoxLogo} alt="" className="size-5 shrink-0 object-contain" />;
}

const chrome = {
  href: companionListing,
  name: 'Chrome Web Store',
  action: 'Install from Chrome Web Store',
  icon: Chrome,
};
const firefox = {
  href: firefoxListing,
  name: 'Mozilla Add-ons',
  action: 'Add to Firefox',
  icon: FirefoxLogo,
};
const primary =
  install.primary === 'chrome' ? chrome : install.primary === 'firefox' ? firefox : undefined;

export function InstallButton() {
  if (!primary) return null;
  return (
    <Button asChild className="cp-action">
      <a href={primary.href} target="_blank" rel="noreferrer">
        <primary.icon /> {primary.action} <ArrowUpRight />
      </a>
    </Button>
  );
}

export function CompanionStores({ installed = false }: { installed?: boolean }) {
  return (
    <div className="cp-stores">
      {!installed && message && (
        <p className="cp-compatibility">
          {isFirefox && !firefoxListing ? <FirefoxLogo /> : <Monitor size={18} />}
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
                <FirefoxLogo /> Firefox in review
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
              <store.icon size={16} /> {store.name} <ArrowUpRight size={15} />
            </a>
          );
        })}
      </div>
    </div>
  );
}
