/**
 * "Life at Roavion" culture section on /careers:
 *   - renders every configured moment and value
 *   - a moment with a photo renders an <img> with alt text; without one it
 *     falls back to the emoji placeholder (decorative, hidden from readers)
 *   - it sits between "Why Autobacs" and the apply form, and the split markup
 *     still renders the form (the split must not drop either half)
 */

import { render, screen, within } from '@testing-library/react';
import LifeAtWork from './LifeAtWork';
import CareersApplication from './CareersApplication';
import { CULTURE_MOMENTS, CULTURE_VALUES, type CultureMoment } from './cultureMoments';

describe('LifeAtWork', () => {
  it('renders every default moment and value', () => {
    render(<LifeAtWork />);
    const list = screen.getByRole('list', { name: 'Team moments' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(CULTURE_MOMENTS.length);
    for (const m of CULTURE_MOMENTS) expect(screen.getByText(m.title)).toBeInTheDocument();
    for (const v of CULTURE_VALUES) expect(screen.getByText(v.title)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /not just a company/i })).toBeInTheDocument();
    expect(screen.getByText('Life at Roavion')).toBeInTheDocument();
  });

  it('includes Christmas, Onam and Black Friday', () => {
    const ids = CULTURE_MOMENTS.map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(['christmas', 'onam', 'black-friday']));
  });

  it('uses a photo when given, and an emoji placeholder otherwise', () => {
    const moments: CultureMoment[] = [
      {
        id: 'with-photo',
        when: 'Onam',
        title: 'Sadhya',
        blurb: 'Lunch',
        emoji: '🌼',
        tint: ['#fff', '#eee'],
        image: { src: '/images/careers/onam.webp', alt: 'The team at Onam sadhya' },
      },
      { id: 'no-photo', when: 'Dec', title: 'Christmas', blurb: 'Cake', emoji: '🎄', tint: ['#fff', '#eee'] },
    ];
    const { container } = render(<LifeAtWork moments={moments} values={[]} />);
    expect(screen.getByAltText('The team at Onam sadhya')).toBeInTheDocument();
    expect(container.querySelectorAll('img')).toHaveLength(1);
    const emoji = screen.getByText('🎄');
    expect(emoji).toHaveAttribute('aria-hidden', 'true');
    // No values → no values strip.
    expect(screen.queryByText(/what it’s like to work here/i)).not.toBeInTheDocument();
  });

  it('renders nothing when there is no content', () => {
    const { container } = render(<LifeAtWork moments={[]} values={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('CareersApplication — culture section placement', () => {
  it('sits after "Why Autobacs" and before the apply form, with both halves rendered', () => {
    const { container } = render(<CareersApplication postings={[]} />);
    const life = container.querySelector('#rv-life');
    const roles = container.querySelector('#rv-roles');
    const form = container.querySelector('#rv-form');
    expect(life && roles && form).toBeTruthy();
    // DOCUMENT_POSITION_FOLLOWING = 4
    expect(roles!.compareDocumentPosition(life!) & 4).toBeTruthy();
    expect(life!.compareDocumentPosition(form!) & 4).toBeTruthy();
    expect(container.querySelector('#rv-appForm')).toBeTruthy();
    expect(container.innerHTML).not.toContain('CULTURE_SLOT');
  });
});
