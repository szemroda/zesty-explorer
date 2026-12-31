import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FileName } from './FileName';

it('cuts the folders of a long name and keeps its end', () => {
  render(<FileName name="/marketing/campaigns/2026/spring/landing-page.json" />);

  expect(screen.getByText('/marketing/campaigns/202')).toHaveClass('truncate');
  expect(screen.getByText('6/spring/landing-page.json')).toHaveClass('shrink-0');
});
