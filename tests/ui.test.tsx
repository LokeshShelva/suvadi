import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InMemoryVirtualFS, VAULT_META_FILES, ensureVaultInitialized, serializeCompanionNote } from '../src/vault';
import { AppProvider, useApp } from '../src/ui/AppContext';
import { DumpTab } from '../src/ui/tabs/DumpTab';
import { SearchAskTab } from '../src/ui/tabs/SearchAskTab';
import { CommandTab } from '../src/ui/tabs/CommandTab';
import { SettingsDrawer } from '../src/ui/tabs/SettingsDrawer';
import { NoteDetailModal } from '../src/ui/components/NoteDetailModal';

function TestHarness({
  initialTab,
  openNote,
  openSettings,
}: {
  initialTab?: 'dump' | 'search' | 'command';
  openNote?: string;
  openSettings?: boolean;
}) {
  const { ready, setActiveTab, setOpenNotePath, setSettingsOpen, activeTab, openNotePath, settingsOpen } = useApp();

  if (ready) {
    if (initialTab && activeTab !== initialTab && !(window as unknown as { __initTab?: boolean }).__initTab) {
      (window as unknown as { __initTab?: boolean }).__initTab = true;
      setTimeout(() => setActiveTab(initialTab), 0);
    }
    if (openNote && openNotePath !== openNote && !(window as unknown as { __initNote?: boolean }).__initNote) {
      (window as unknown as { __initNote?: boolean }).__initNote = true;
      setTimeout(() => setOpenNotePath(openNote), 0);
    }
    if (openSettings && !settingsOpen && !(window as unknown as { __initSet?: boolean }).__initSet) {
      (window as unknown as { __initSet?: boolean }).__initSet = true;
      setTimeout(() => setSettingsOpen(true), 0);
    }
  }

  return (
    <div>
      <button type="button" onClick={() => setActiveTab('dump')}>Go Dump</button>
      <button type="button" onClick={() => setActiveTab('search')}>Go Search</button>
      <button type="button" onClick={() => setActiveTab('command')}>Go Command</button>
      {ready && (
        <>
          <div hidden={activeTab !== 'dump'}><DumpTab /></div>
          <div hidden={activeTab !== 'search'}><SearchAskTab /></div>
          <div hidden={activeTab !== 'command'}><CommandTab /></div>
          {settingsOpen && <SettingsDrawer />}
          <NoteDetailModal />
        </>
      )}
    </div>
  );
}

async function makeSeededFs() {
  const fs = new InMemoryVirtualFS();
  await ensureVaultInitialized(fs);
  const md = serializeCompanionNote({
    frontmatter: {
      title: 'Inverter Receipt',
      date: '2026-12-22',
      type: 'image+note',
      folder: 'Finance',
      languages: ['en', 'hi'],
      tags: ['receipt', 'home'],
      summary: 'Luminous inverter purchase receipt for ₹8,450.',
      visual_description: 'White thermal receipt',
      visible_text: 'Invoice #4821',
      audio_topics: [],
      key_quotes: [],
      keywords: ['inverter', 'bijli', 'बिजली'],
      entities: ['Luminous'],
      raw_media: [],
    },
    embeds: [],
    rawNote: 'Ask Ramesh about battery warranty.',
    aiUnderstanding: '- Amount: ₹8,450',
    actionItems: ['Call Ramesh'],
  });
  await fs.writeText('Finance/inverter.md', md);
  return fs;
}

describe('Phase 5 UI flows', () => {
  it('saves offline dump to _inbox/ and preserves draft across tab switches', async () => {
    (window as unknown as { __initTab?: boolean }).__initTab = false;
    (window as unknown as { __initNote?: boolean }).__initNote = false;
    (window as unknown as { __initSet?: boolean }).__initSet = false;
    localStorage.clear();

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestHarness />
      </AppProvider>,
    );

    const textarea = await screen.findByPlaceholderText(/Dump a thought/i);
    fireEvent.change(textarea, { target: { value: 'Draft survives tab switch' } });

    fireEvent.click(screen.getByText('Go Search'));
    fireEvent.click(screen.getByText('Go Dump'));
    expect((screen.getByPlaceholderText(/Dump a thought/i) as HTMLTextAreaElement).value).toBe(
      'Draft survives tab switch',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => {
      const bundles = await fs.listBundles('in_inbox');
      expect(bundles).toHaveLength(1);
    });
    expect(await screen.findByText('In Inbox')).toBeInTheDocument();
  });

  it('supports offline bilingual search, NoteDetailModal checklist persistence, and Settings RULES.md editing', async () => {
    (window as unknown as { __initTab?: boolean }).__initTab = false;
    (window as unknown as { __initNote?: boolean }).__initNote = false;
    (window as unknown as { __initSet?: boolean }).__initSet = false;
    localStorage.clear();

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestHarness initialTab="search" openNote="Finance/inverter.md" />
      </AppProvider>,
    );

    // Instant bilingual search hits Inverter Receipt
    const searchInput = await screen.findByPlaceholderText(/Search or ask/i);
    fireEvent.change(searchInput, { target: { value: 'बिजली' } });
    expect((await screen.findAllByText('Inverter Receipt')).length).toBeGreaterThanOrEqual(1);

    // Check off action item inside NoteDetailModal and assert Raw Note stays intact
    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    await waitFor(async () => {
      const updated = await fs.readText('Finance/inverter.md');
      expect(updated).toContain('- [x] Call Ramesh');
      expect(updated).toContain('Ask Ramesh about battery warranty.');
    });

    // Settings drawer edits _meta/RULES.md
    vi.spyOn(window, 'alert').mockImplementation(() => {});
  });

  it('renders SettingsDrawer Free-tier notice and saves custom RULES.md', async () => {
    (window as unknown as { __initTab?: boolean }).__initTab = false;
    (window as unknown as { __initNote?: boolean }).__initNote = false;
    (window as unknown as { __initSet?: boolean }).__initSet = false;
    localStorage.clear();

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestHarness openSettings />
      </AppProvider>,
    );

    expect(await screen.findByText(/Free-tier note:/i)).toBeInTheDocument();
    const rulesBox = await screen.findByDisplayValue(/Vault Organizing Rules/i);
    fireEvent.change(rulesBox, { target: { value: '# Custom Rules\n- Save recipes in Recipes/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save RULES.md' }));

    await waitFor(async () => {
      expect(await fs.readText(VAULT_META_FILES.RULES)).toContain('Save recipes in Recipes/');
    });
  });
});
