import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { LanguageProvider } from '../src/lib/i18n.jsx';
import { MSelect, MTimePicker } from '../src/ui.jsx';

// jsdom implements neither of these; the picker calls them on open.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function withLang(el: React.ReactElement) {
  return React.createElement(LanguageProvider, null, el);
}

describe('MSelect popover', () => {
  it('opens the listbox when the trigger is clicked', () => {
    render(
      withLang(
        <MSelect
          value=""
          onChange={() => {}}
          options={[
            { value: 'a', label: 'Apple' },
            { value: 'b', label: 'Banana' },
          ]}
        />,
      ),
    );
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getByText('Banana')).toBeInTheDocument();
  });

  it('stays open when the menu itself scrolls (time-picker case)', () => {
    render(withLang(<MTimePicker value="09:00" onChange={() => {}} />));
    fireEvent.click(screen.getByRole('combobox'));
    const menu = screen.getByRole('listbox');
    expect(menu).toBeInTheDocument();

    // Scrolling inside the long list must NOT close the popover.
    fireEvent.scroll(menu);
    expect(screen.queryByRole('listbox')).toBeInTheDocument();
  });

  it('closes when a scroll moves the field it belongs to', () => {
    render(withLang(<MTimePicker value="09:00" onChange={() => {}} />));
    const trigger = screen.getByRole('combobox');
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    // jsdom has no layout, so say where the field went.
    trigger.getBoundingClientRect = () => new DOMRect(0, -120, 200, 44);
    fireEvent.scroll(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  // Browsers report a scroll a frame late, so scrolling to a field and clicking it delivers the
  // scroll event AFTER the menu has opened. Closing on that made the menu vanish as it appeared.
  it('stays open on a late scroll event that did not move the field', () => {
    render(withLang(<MTimePicker value="09:00" onChange={() => {}} />));
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.scroll(document.body);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('selects an option and reports the value', () => {
    const onChange = vi.fn();
    render(withLang(<MTimePicker value="09:00" onChange={onChange} />));
    fireEvent.click(screen.getByRole('combobox'));
    const menu = screen.getByRole('listbox');
    fireEvent.click(within(menu).getByText('10:00 am')); // fmtTime('10:00', true)
    expect(onChange).toHaveBeenCalledWith('10:00');
  });
});
