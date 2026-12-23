import { createFileRoute, useLocation } from '@tanstack/react-router';
import { useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { CompanionGuide } from '@/components/app/companion/CompanionGuide';

export const Route = createFileRoute('/companion')({
  component: CompanionPage,
});

function CompanionPage() {
  const hash = useLocation({ select: location => location.hash });
  useEffect(() => {
    if (['privacy', 'help', 'contact'].includes(hash))
      document.getElementById(hash)?.scrollIntoView();
  }, [hash]);
  return (
    <>
      <Helmet title="SWUBASE Companion | Help and privacy" />
      <CompanionGuide origin={window.location.origin} />
    </>
  );
}
