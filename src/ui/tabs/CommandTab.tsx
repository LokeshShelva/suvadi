import { useEffect, useState } from 'react';
import { VAULT_META_FILES } from '../../vault';
import type { CommandRunResult, PlannedOperation } from '../../agent';
import { useApp } from '../AppContext';
import { VoiceRecorder } from '../components/VoiceRecorder';
import { IconAlert, IconFolder, IconSparkle } from '../components/Icons';

function describeOp(op: PlannedOperation): { badge: string; text: string } {
  switch (op.kind) {
    case 'write_note':
      return {
        badge: op.allowMergeAppend ? 'merge' : op.existed ? 'update' : 'create',
        text: op.path,
      };
    case 'move_file':
      return { badge: 'move', text: `${op.src} → ${op.dest}` };
    case 'archive_file':
      return { badge: 'archive', text: `${op.path} → Archive/` };
    case 'update_rules':
      return { badge: 'rule', text: op.ruleText };
  }
}

export function CommandTab() {
  const { fs, online, settings, runCommand, applyActionPlan, allNotesCount, setSettingsOpen } = useApp();

  const [cmdText, setCmdText] = useState('');
  const [voiceCmd, setVoiceCmd] = useState<Blob | null>(null);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CommandRunResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [logTail, setLogTail] = useState('');

  const hasKey = settings.apiKey.trim().length > 0;

  useEffect(() => {
    void (async () => {
      if (await fs.exists(VAULT_META_FILES.LOG)) {
        const raw = await fs.readText(VAULT_META_FILES.LOG);
        const lines = raw
          .split('\n')
          .filter((l) => l.startsWith('- '))
          .slice(-6)
          .reverse();
        setLogTail(lines.join('\n'));
      }
    })();
  }, [fs, result, statusMessage, allNotesCount]);

  const execute = async (override?: { preset?: 'tidy_folders'; textCommand?: string }) => {
    if (running) return;
    setRunning(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await runCommand(
        override?.preset
          ? { preset: override.preset }
          : {
              textCommand: override?.textCommand ?? (cmdText.trim() || undefined),
              audioCommand: voiceCmd ?? undefined,
            },
      );
      setResult(res);
      if (res.status === 'executed') {
        setCmdText('');
        setVoiceCmd(null);
        setStatusMessage(`Applied ${res.execution?.appliedCount ?? 0} change(s): ${res.summary}`);
      } else if (res.status === 'no_changes') {
        setStatusMessage(res.summary);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!result || result.status !== 'awaiting_confirmation' || applying) return;
    setApplying(true);
    setError(null);
    try {
      const exec = await applyActionPlan(result.plan);
      setStatusMessage(
        exec.failed.length > 0
          ? `Applied ${exec.appliedCount} operation(s), ${exec.failed.length} failed.`
          : `Applied ${exec.appliedCount} operation(s) successfully.`,
      );
      setResult(null);
      setCmdText('');
      setVoiceCmd(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const handleCancel = () => {
    setResult(null);
    setStatusMessage('Cancelled — no files were changed.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!hasKey && (
        <div className="notice notice-warn">
          <IconAlert size={18} />
          <span>
            Add your Gemini API key in{' '}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'inherit',
                fontWeight: 700,
                textDecoration: 'underline',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              Settings
            </button>{' '}
            to run organizing commands.
          </span>
        </div>
      )}

      <div className="card">
        <textarea
          id="command-input"
          placeholder="Tell the agent how to organize (e.g. “Move Goa photos to Trips/Goa”)…"
          value={cmdText}
          onChange={(e) => setCmdText(e.target.value)}
        />
        <VoiceRecorder audioBlob={voiceCmd} onChange={setVoiceCmd} label="Voice command" />

        <div className="row-wrap">
          <button
            id="tidy-folders-btn"
            type="button"
            className="chip"
            disabled={running || !online || !hasKey}
            onClick={() => void execute({ preset: 'tidy_folders' })}
          >
            <IconFolder size={14} /> Tidy Folders
          </button>
          <span className="spacer" />
          <button
            id="run-command-btn"
            type="button"
            className="btn btn-primary"
            disabled={running || (!cmdText.trim() && !voiceCmd) || !online || !hasKey}
            onClick={() => void execute()}
          >
            <IconSparkle size={16} />
            {running ? 'Planning…' : 'Run Command'}
          </button>
        </div>
      </div>

      {error && (
        <div className="notice notice-danger">
          <IconAlert size={18} />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && <div className="notice notice-success">{statusMessage}</div>}

      {/* Action Plan Preview Gate */}
      {result?.status === 'awaiting_confirmation' && (
        <div className="card" style={{ borderColor: 'var(--warn)' }}>
          <div className="row-between">
            <span className="detail-section-label" style={{ margin: 0, color: 'var(--warn)' }}>
              Action Plan Preview
            </span>
            {result.fallbackUsed && <span className="chip-static chip-warn">429 fallback</span>}
          </div>

          <p style={{ margin: 0, fontWeight: 600 }}>{result.plan.summary}</p>

          <div className="row-wrap">
            {result.plan.confirmationReasons.map((reason) => (
              <span key={reason} className="chip-static chip-warn">
                {reason}
              </span>
            ))}
          </div>

          {result.plan.warnings.length > 0 && (
            <div className="notice notice-warn">
              <IconAlert size={16} />
              <div>
                {result.plan.warnings.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
            </div>
          )}

          <ul className="op-list" aria-label="Planned operations">
            {result.plan.operations.map((op, i) => {
              const info = describeOp(op);
              return (
                <li key={`${info.badge}-${i}`} className="op-row">
                  <span className="chip-static">{info.badge}</span>
                  <span className="mono">{info.text}</span>
                </li>
              );
            })}
          </ul>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button id="cancel-plan-btn" type="button" className="btn btn-secondary" onClick={handleCancel}>
              Cancel
            </button>
            <button
              id="apply-plan-btn"
              type="button"
              className="btn btn-primary"
              disabled={applying}
              onClick={() => void handleApply()}
            >
              {applying ? 'Applying…' : 'Apply Plan'}
            </button>
          </div>
        </div>
      )}

      {/* Recent Log */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="section-heading">
          <h2>Recent Activity</h2>
          <span className="faint mono">_meta/LOG.md</span>
        </div>
        {logTail ? (
          <pre className="meta-pre">{logTail}</pre>
        ) : (
          <p className="faint">No organizing activity logged yet.</p>
        )}
      </div>
    </div>
  );
}
