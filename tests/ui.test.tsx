import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InMemoryVirtualFS, VAULT_META_FILES, ensureVaultInitialized, serializeCompanionNote } from '../src/vault';
import { runUnifiedAsk } from '../src/agent/unifiedAsk';
import { MediaTransport } from '../src/agent/mediaTransport';
import type { ModelClient } from '../src/agent/types';
import { AppProvider } from '../src/ui/AppContext';
import { HomeScreen } from '../src/ui/HomeScreen';
import { SettingsDrawer } from '../src/ui/tabs/SettingsDrawer';
import { NoteDetailModal } from '../src/ui/components/NoteDetailModal';
import { useApp } from '../src/ui/AppContext';

function TestApp({ openNote, openSettings }: { openNote?: string; openSettings?: boolean }) {
  const { ready, setOpenNotePath, setSettingsOpen, openNotePath, settingsOpen } = useApp();
  if (ready) {
    const win = window as unknown as { __initNote?: boolean; __initSet?: boolean };
    if (openNote && openNotePath !== openNote && !win.__initNote) {
      win.__initNote = true;
      setTimeout(() => setOpenNotePath(openNote), 0);
    }
    if (openSettings && !settingsOpen && !win.__initSet) {
      win.__initSet = true;
      setTimeout(() => setSettingsOpen(true), 0);
    }
  }
  return (
    <div className="sv-app">
      {ready && (
        <>
          <HomeScreen />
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

describe('Suvadi single-screen UI flows', () => {
  it('saves offline text capture to _inbox/, clears InputBar, and shows nokey status on the card', async () => {
    const win = window as unknown as { __initNote?: boolean; __initSet?: boolean };
    win.__initNote = false;
    win.__initSet = false;
    localStorage.clear();

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestApp />
      </AppProvider>,
    );

    const input = await screen.findByPlaceholderText('Note or question');
    // No launch API key banner
    expect(screen.queryByText(/Free tier/i)).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Buy milk and atta' } });
    // Both Ask and Save appear when there is text
    expect(screen.getByRole('button', { name: 'Ask' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const bundles = await fs.listBundles('in_inbox');
      expect(bundles).toHaveLength(1);
    });
    expect((screen.getByPlaceholderText('Note or question') as HTMLTextAreaElement).value).toBe('');
    expect(await screen.findByText(/Saved\. Add a Gemini key to organize it\./i)).toBeInTheDocument();
  });

  it('shows FilterChips only while typing and supports bilingual offline search and NoteDetail checklist', async () => {
    const win = window as unknown as { __initNote?: boolean; __initSet?: boolean };
    win.__initNote = false;
    win.__initSet = false;
    localStorage.clear();

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestApp openNote="Finance/inverter.md" />
      </AppProvider>,
    );

    const input = await screen.findByPlaceholderText('Note or question');
    expect(screen.queryByRole('group', { name: 'Filter matches by type' })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'बिजली' } });
    expect(screen.getByRole('group', { name: 'Filter matches by type' })).toBeInTheDocument();
    expect((await screen.findAllByText('Inverter Receipt')).length).toBeGreaterThanOrEqual(1);

    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByRole('group', { name: 'Filter matches by type' })).not.toBeInTheDocument();

    // Check off action item inside NoteDetailModal and confirm Raw Note stays untouched
    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    await waitFor(async () => {
      const updated = await fs.readText('Finance/inverter.md');
      expect(updated).toContain('- [x] Call Ramesh');
      expect(updated).toContain('Ask Ramesh about battery warranty.');
    });
  });

  it('renders SettingsDrawer Free-tier notice, Tidy Folders, Recent Activity, and saves RULES.md', async () => {
    const win = window as unknown as { __initNote?: boolean; __initSet?: boolean };
    win.__initNote = false;
    win.__initSet = false;
    localStorage.clear();
    vi.spyOn(window, 'alert').mockImplementation(() => {});

    const fs = await makeSeededFs();
    render(
      <AppProvider customFs={fs}>
        <TestApp openSettings />
      </AppProvider>,
    );

    expect(await screen.findByText(/Gemini's Free tier/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tidy Folders' })).toBeInTheDocument();
    expect(screen.getByText('Recent Activity')).toBeInTheDocument();

    const rulesBox = await screen.findByLabelText('RULES.md');
    fireEvent.change(rulesBox, { target: { value: '# Custom Rules\n- Save recipes in Recipes/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save RULES.md' }));

    await waitFor(async () => {
      expect(await fs.readText(VAULT_META_FILES.RULES)).toContain('Save recipes in Recipes/');
    });
  });
});

describe('runUnifiedAsk routing and safety gate', () => {
  it('intercepts risky commands in dry-run ActionPlan without mutating files', async () => {
    const fs = await makeSeededFs();
    await fs.writeText('Notes/a.md', '# a');
    await fs.writeText('Notes/b.md', '# b');
    await fs.writeText('Notes/c.md', '# c');
    await fs.writeText('Notes/d.md', '# d');

    const noopFilesApi = {
      uploadFile: vi.fn(),
      getFile: vi.fn(),
    };

    let turn = 0;
    const mockClient: ModelClient = {
      generate: async () => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            functionCalls: [
              { name: 'move_file', args: { src: 'Notes/a.md', dest: 'Trips/a.md' } },
              { name: 'move_file', args: { src: 'Notes/b.md', dest: 'Trips/b.md' } },
              { name: 'move_file', args: { src: 'Notes/c.md', dest: 'Trips/c.md' } },
              { name: 'move_file', args: { src: 'Notes/d.md', dest: 'Trips/d.md' } },
            ],
            rawCandidateParts: [],
            modelUsed: 'gemini-3.5-flash-lite',
            fallbackUsed: false,
          };
        }
        return {
          text: '```json\n{"intent":"command","interpretedQuery":"Move 4 notes to Trips","summary":"Move 4 notes to Trips/"}\n```',
          functionCalls: [],
          rawCandidateParts: [],
          modelUsed: 'gemini-3.5-flash-lite',
          fallbackUsed: false,
        };
      },
    };

    const mediaTransport = new MediaTransport(fs, noopFilesApi);
    const out = await runUnifiedAsk(
      { text: 'Move notes to Trips', preferFastModelForCommands: true },
      { fs, modelClient: mockClient, mediaTransport },
    );

    expect(out.kind).toBe('command');
    if (out.kind === 'command') {
      expect(out.result.status).toBe('awaiting_confirmation');
      expect(out.result.plan.operations).toHaveLength(4);
    }
    // Dry-run invariant: files were NOT moved yet
    expect(await fs.exists('Notes/a.md')).toBe(true);
    expect(await fs.exists('Trips/a.md')).toBe(false);
  });
});
