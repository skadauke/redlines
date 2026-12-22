import type { Metadata } from 'next';
import Link from 'next/link';
import { ButtonLink, Actions } from '../../../components/button';
import { Footer } from '../../../components/footer';
import { BrandMark } from '../../../components/icons';
import { Points, Rich, SectionBody, SectionTitle, cardGrid } from '../../../components/section';
import { SoundDiagram } from '../../../components/sound-diagram';
import { links, sound } from '../../../lib/site';
import { product } from '../../../site.config.mjs';

// As the layout does for the home page: the canonical and Open Graph URLs only where the deploy
// sets SITE_URL (layout.tsx's metadataBase), each this page's own.
const siteUrl = process.env.SITE_URL || undefined;

export const metadata: Metadata = {
  title: sound.title,
  description: sound.description,
  ...(siteUrl ? { alternates: { canonical: '/sound/' } } : {}),
  openGraph: {
    type: 'website',
    siteName: product.name,
    title: sound.title,
    description: sound.description,
    ...(siteUrl ? { url: '/sound/' } : {}),
    // The site's social image (src/app/opengraph-image.png), which a page's own openGraph replaces.
    images: [{ url: '/opengraph-image.png', width: 1200, height: 630, type: 'image/png' }],
  },
};

// What keeping the file sound means to a person, how each edit is checked, and what doesn't hold
// yet. docs/soundness.md and docs/hardening.md are the contributors' versions; each claim here is
// one of theirs. Link (not <a>) adds the base path.
export default function Sound() {
  return (
    <div className="wrap">
      <header className="flex items-center justify-between gap-4 py-5">
        <Link
          href="/"
          aria-label={sound.home}
          className="flex items-center gap-2.5 font-display text-19 leading-none font-bold tracking-[-0.015em]"
        >
          <BrandMark className="size-6.5" />
          {product.name}
        </Link>
      </header>
      <main id="main">
        <section aria-labelledby="sound-title" className="pt-10 pb-16">
          <h1 id="sound-title" className="font-display text-hero font-bold text-balance">
            {sound.heading}
          </h1>
          <p className="mt-5 max-w-[38rem] text-17 text-pretty text-ink-2">{sound.lede}</p>
        </section>

        <section aria-labelledby="means-title" className="border-t border-rule py-16">
          <SectionTitle id="means-title">{sound.means.title}</SectionTitle>
          <SectionBody text={sound.means.body} />
          <ul className={`mt-8 lg:grid-cols-3 ${cardGrid}`}>
            {sound.means.cards.map((card) => (
              <li key={card.title}>
                <h3 className="text-16 leading-[1.3] font-semibold">{card.title}</h3>
                <p className="mt-2 text-15 text-ink-2">
                  <Rich text={card.body} chip />
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="held-title" className="border-t border-rule py-16">
          <SectionTitle id="held-title">{sound.held.title}</SectionTitle>
          <SectionBody text={sound.held.body} className="mt-4.5 max-w-[38rem]" />
          <SoundDiagram />
        </section>

        <section aria-labelledby="tested-title" className="border-t border-rule py-16">
          <SectionTitle id="tested-title">{sound.tested.title}</SectionTitle>
          <Points points={sound.tested.points} />
          <p className="mt-5.5 max-w-[33rem] text-15 text-ink-3">{sound.tested.proved}</p>
        </section>

        <section aria-labelledby="gaps-title" className="border-t border-rule py-16">
          <SectionTitle id="gaps-title">{sound.gaps.title}</SectionTitle>
          <SectionBody text={sound.gaps.body} />
          <ul className={`mt-8 sm:grid-cols-2 ${cardGrid}`}>
            {sound.gaps.items.map((item) => (
              <li key={item.title}>
                <h3 className="text-15 leading-[1.3] font-semibold">{item.title}</h3>
                <p className="mt-1.5 text-14 text-ink-2">
                  <Rich text={item.body} chip />
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="more-title" className="border-t border-rule py-16">
          <SectionTitle id="more-title">{sound.more.title}</SectionTitle>
          <SectionBody text={sound.more.body} />
          <Actions>
            <ButtonLink href={links.soundness}>{sound.more.soundness}</ButtonLink>
            <ButtonLink href={links.hardening} variant="ghost">
              {sound.more.hardening}
            </ButtonLink>
          </Actions>
        </section>
      </main>
      <Footer />
    </div>
  );
}
