import { ArrowUpRight, Chrome, Clock3, Globe, Monitor } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { install } from './companionBrowser';
import { companionListing } from './links';

const { isFirefox, firefoxListing, message } = install;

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
  icon: Globe,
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
          {isFirefox ? <Clock3 size={18} /> : <Monitor size={18} />}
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
                <Clock3 size={16} /> Firefox in review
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
