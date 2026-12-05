import { useEffect, useMemo, useState } from 'react';
import type { AppState, OrbitalJob, Plan, Run } from '../../api';
import { useNow } from '../../state/clock';
import { useDisplayPlan, useStore } from '../../state/store';
import { C, jobColor } from '../../lib/colors';
import { dur, hm } from '../../lib/time';
import { ChevronLeft, Plus, Trash } from '../icons';

const TRACE_LABEL: Record<string, string> = {
  selector: 'selector',
  release: 'release',
  uplink: 'uplink',
  overlap: 'exclusive',
  sunlight: 'sunlight',
  power: 'power',
  dutyCycle: 'duty cycle',
  energy: 'energy',
  thermal: 'thermal',
  storage: 'storage',
  downlink: 'downlink',
};

function satName(st: AppState, id: string) {
  return st.satellites.find((s) => s.id === id)?.name ?? id;
}

export function RunTrace({ run, plan, st, onBack }: { run: Run; plan: Plan; st: AppState; onBack: () => void }) {
  const dls = plan.downlinks.filter((d) => d.runId === run.id);
  const active = (run.activeSegments ?? []).reduce((a, [s, e]) => a + (e - s), 0) || run.endMin - run.startMin;
  const allOk = run.trace.every((t) => t.ok);
  return (
    <div>
      <button className="back" onClick={onBack}>
        <ChevronLeft width={13} height={13} /> Jobs
      </button>
      <div className="card" style={{ borderColor: jobColor(run.colorIndex) + '88' }}>
        <div className="card-h">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <i className="swatch" style={{ background: jobColor(run.colorIndex) }} />
            <span className="mono" style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {run.jobName} <span className="muted">#{run.runIndex}</span>
            </span>
          </div>
          <span className={`badge ${plan.state === 'proposed' ? 'violet' : 'gray'}`}>plan #{plan.seq}</span>
        </div>
        <div className="row-gap" style={{ marginBottom: 10 }}>
          {run.late ? <span className="badge amber">Late delivery</span> : run.deliveredMin !== null ? <span className="badge green">On time</span> : <span className="badge red">No downlink</span>}
          {run.frozen && <span className="badge violet">Frozen (pre-uplink)</span>}
          {allOk ? <span className="badge green">All constraints ✔</span> : <span className="badge red">Constraint failed</span>}
        </div>
        <dl className="kv">
          <dt>Satellite</dt>
          <dd>{satName(st, run.satId)}</dd>
          <dt>Execution</dt>
          <dd>
            {hm(st.epoch, run.startMin)} → {hm(st.epoch, run.endMin)}Z
          </dd>
          <dt>Active compute</dt>
          <dd>
            {dur(active)} of {dur(run.endMin - run.startMin)} span · {run.activeSegments?.length ?? 1} seg
          </dd>
          <dt>Load · output</dt>
          <dd>
            {run.powerW} W · {run.outputMB.toLocaleString()} MB
          </dd>
          <dt>Delivered</dt>
          <dd style={{ color: run.late ? C.amber : run.deliveredMin === null ? C.red : C.green }}>
            {run.deliveredMin === null ? '—' : `${hm(st.epoch, run.deliveredMin)}Z (+${dur(run.deliveredMin - run.endMin)})`}
          </dd>
          <dt>Deadline</dt>
          <dd>{hm(st.epoch, run.deadlineMin)}Z</dd>
        </dl>
      </div>

      <div className="card">
        <div className="card-h">
          <h3>Constraint trace</h3>
          <span className="dim" style={{ fontSize: 10.5 }}>
            why here
          </span>
        </div>
        <ul className="trace">
          {run.trace.map((t, i) => (
            <li key={i}>
              <span className={t.ok ? 'ok' : 'bad'}>{t.ok ? '✔' : '✕'}</span>
              <span className="k">{TRACE_LABEL[t.constraint] ?? t.constraint}</span>
              <span>{t.detail}</span>
            </li>
          ))}
          {run.trace.length === 0 && <div className="empty">No trace recorded.</div>}
        </ul>
      </div>

      {dls.length > 0 && (
        <div className="card">
          <div className="card-h">
            <h3>Downlink allocations</h3>
          </div>
          <div className="list">
            {dls.map((d, i) => (
              <div className="list-row" key={i}>
                <span className="mono" style={{ color: C.cyan, width: 44, fontWeight: 600 }}>
                  {st.stations.find((s) => s.id === d.stationId)?.code ?? d.stationId}
                </span>
                <span className="mono grow">
                  {hm(st.epoch, d.startMin)}–{hm(st.epoch, d.endMin)}
                </span>
                <span className="mono muted">{Math.round(d.mb).toLocaleString()} MB</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function JobRow({ job, plan, st, open, onToggle }: { job: OrbitalJob; plan: Plan; st: AppState; open: boolean; onToggle: () => void }) {
  const openRun = useStore((s) => s.openRun);
  const showProposal = useStore((s) => s.showProposal && !!s.state?.proposal);
  const deleteJob = useStore((s) => s.deleteJob);
  const busy = useStore((s) => s.busy);
  const runs = plan.runs.filter((r) => r.jobName === job.name).sort((a, b) => a.runIndex - b.runIndex);
  const unplaced = plan.unplaced.filter((u) => u.jobName === job.name);
  const ratio = job.totalRuns ? job.placedRuns / job.totalRuns : 0;
  const status =
    job.placedRuns === job.totalRuns ? (
      <span className="badge green">Placed</span>
    ) : job.placedRuns === 0 ? (
      <span className="badge red">Rejected</span>
    ) : (
      <span className="badge amber">Partial</span>
    );
  const sel = Object.entries(job.spec.selector?.matchLabels ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  return (
    <div className="job-item">
      <div className="jh" onClick={onToggle}>
        <i className="swatch" style={{ background: jobColor(job.colorIndex) }} />
        <span className="jname">{job.name}</span>
        {job.state === 'pending' && <span className="badge violet">pending</span>}
        {status}
      </div>
      <div className="jmeta">
        <span className="progress" title={`${job.placedRuns}/${job.totalRuns} runs placed`}>
          <i style={{ width: `${ratio * 100}%`, background: ratio === 1 ? C.green : ratio === 0 ? C.red : C.amber }} />
        </span>
        <span className="mono">
          {job.placedRuns}/{job.totalRuns} runs
        </span>
        <span>
          prio <span className="mono">{job.spec.workload.priority}</span>
        </span>
        <span className="mono">{job.spec.workload.powerWatts} W</span>
        <span className="mono" title="selector">
          {sel}
        </span>
      </div>
      {open && (
        <div className="jbody">
          {runs.map((r) => (
            <div key={r.id} className="run-chip" onClick={() => openRun({ runId: r.id, source: showProposal ? 'proposal' : 'active' })}>
              <span className="muted" style={{ width: 24 }}>
                #{r.runIndex}
              </span>
              <span style={{ width: 54 }}>{satName(st, r.satId)}</span>
              <span className="muted">
                {hm(st.epoch, r.startMin)}–{hm(st.epoch, r.endMin)}
              </span>
              <span style={{ flex: 1 }} />
              <span style={{ color: r.late ? C.amber : r.deliveredMin === null ? C.red : C.green }}>
                {r.deliveredMin === null ? 'no dl' : `⇣ ${hm(st.epoch, r.deliveredMin)}`}
              </span>
            </div>
          ))}
          {unplaced.map((u) => (
            <div key={u.runIndex} className="run-chip" style={{ cursor: 'default' }}>
              <span className="muted" style={{ width: 24 }}>
                #{u.runIndex}
              </span>
              <span style={{ color: C.red, fontFamily: 'var(--sans)' }}>
                ✕ {u.reason} <span className="muted">({u.binding})</span>
              </span>
            </div>
          ))}
          <div className="row-gap" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
            <button
              className="btn sm danger"
              disabled={busy}
              onClick={() => {
                if (confirm(`Delete job ${job.name}? This creates a replan proposal.`)) void deleteJob(job.name);
              }}
            >
              <Trash width={12} height={12} /> Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Composer({ onDone }: { onDone: (jobName: string | null) => void }) {
  const templates = useStore((s) => s.templates);
  const submitJob = useStore((s) => s.submitJob);
  const busy = useStore((s) => s.busy);
  const err = useStore((s) => s.actionError);
  const clearErr = useStore((s) => s.clearActionError);
  const [tpl, setTpl] = useState(0);
  const [yaml, setYaml] = useState(templates[0]?.yaml ?? '');
  useEffect(() => {
    if (!yaml && templates[0]) setYaml(templates[0].yaml);
  }, [templates, yaml]);
  useEffect(() => clearErr, [clearErr]);

  const submit = async () => {
    const before = new Set((useStore.getState().state?.jobs ?? []).map((j) => j.name));
    const ok = await submitJob(yaml);
    if (ok) {
      const after = useStore.getState().state?.jobs ?? [];
      const created = after.find((j) => !before.has(j.name)) ?? after.find((j) => j.state === 'pending');
      onDone(created?.name ?? null);
    }
  };

  return (
    <div>
      <button className="back" onClick={() => onDone(null)}>
        <ChevronLeft width={13} height={13} /> Jobs
      </button>
      <div className="card">
        <div className="card-h">
          <h3>New OrbitalJob</h3>
          <span className="mono dim" style={{ fontSize: 10.5 }}>
            orbitkube.io/v1alpha1
          </span>
        </div>
        <div className="row-gap" style={{ marginBottom: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Template
          </span>
          <select
            value={tpl}
            style={{ flex: 1 }}
            onChange={(e) => {
              const i = Number(e.target.value);
              setTpl(i);
              setYaml(templates[i]?.yaml ?? '');
            }}
          >
            {templates.map((t, i) => (
              <option key={t.name} value={i}>
                {t.name}
              </option>
            ))}
            {templates.length === 0 && <option>(no templates)</option>}
          </select>
        </div>
        {templates[tpl]?.description && (
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
            {templates[tpl].description}
          </div>
        )}
        <textarea className="yaml" spellCheck={false} value={yaml} onChange={(e) => setYaml(e.target.value)} />
        {err && <div className="err">{err}</div>}
        <div className="row-gap" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn ghost" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !yaml.trim()} onClick={submit}>
            {busy ? 'Scheduling…' : 'Submit & schedule'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProposalActions({ compact }: { compact?: boolean }) {
  const approve = useStore((s) => s.approve);
  const discard = useStore((s) => s.discard);
  const busy = useStore((s) => s.busy);
  return (
    <div className="row-gap" style={{ justifyContent: compact ? 'flex-start' : 'flex-end' }}>
      <button className="btn ghost" disabled={busy} onClick={() => void discard()}>
        Discard
      </button>
      <button className="btn violet" disabled={busy} onClick={() => void approve()}>
        ✍ Approve &amp; sign
      </button>
    </div>
  );
}

function SubmitResult({ jobName, st }: { jobName: string; st: AppState }) {
  const setTab = useStore((s) => s.setTab);
  const openRun = useStore((s) => s.openRun);
  const setShowProposal = useStore((s) => s.setShowProposal);
  const plan = st.proposal;
  const job = st.jobs.find((j) => j.name === jobName);
  if (!plan || !job) return null;
  const runs = plan.runs.filter((r) => r.jobName === jobName).sort((a, b) => a.runIndex - b.runIndex);
  const unplaced = plan.unplaced.filter((u) => u.jobName === jobName);
  return (
    <div className="card violet">
      <div className="card-h">
        <h3>Scheduling result</h3>
        <span className="badge violet">Proposal #{plan.seq}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <i className="swatch" style={{ background: jobColor(job.colorIndex) }} />
        <span className="mono" style={{ fontWeight: 600 }}>
          {job.name}
        </span>
        <span style={{ flex: 1 }} />
        <span className="mono" style={{ color: runs.length === job.totalRuns ? C.green : C.amber }}>
          {runs.length}/{job.totalRuns} placed
        </span>
      </div>
      {runs.map((r) => (
        <div
          key={r.id}
          className="run-chip"
          onClick={() => {
            setShowProposal(true);
            openRun({ runId: r.id, source: 'proposal' });
          }}
        >
          <span style={{ color: C.green }}>✔</span>
          <span className="muted">#{r.runIndex}</span>
          <span>{satName(st, r.satId)}</span>
          <span className="muted">{hm(st.epoch, r.startMin)}</span>
          <span style={{ flex: 1 }} />
          <span style={{ color: r.late ? C.amber : C.cyan }}>{r.deliveredMin !== null ? `⇣ ${hm(st.epoch, r.deliveredMin)}` : '—'}</span>
        </div>
      ))}
      {unplaced.map((u) => (
        <div key={u.runIndex} className="run-chip" style={{ cursor: 'default', fontFamily: 'var(--sans)' }}>
          <span style={{ color: C.red }}>✕</span>
          <span className="muted mono">#{u.runIndex}</span>
          <span style={{ color: C.red }}>{u.reason}</span>
        </div>
      ))}
      <div className="row-gap" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        <button className="btn sm ghost" onClick={() => setTab('disrupt')}>
          Review diff →
        </button>
        <ProposalActions />
      </div>
    </div>
  );
}

export function JobsPanel() {
  const st = useStore((s) => s.state)!;
  const plan = useDisplayPlan()!;
  const selectedRun = useStore((s) => s.selectedRun);
  const openRun = useStore((s) => s.openRun);
  const [mode, setMode] = useState<'list' | 'compose'>('list');
  const [openJob, setOpenJob] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);
  useNow(1);

  const traceRun = useMemo(() => {
    if (!selectedRun) return null;
    const p = selectedRun.source === 'proposal' && st.proposal ? st.proposal : st.activePlan;
    const r = p.runs.find((x) => x.id === selectedRun.runId);
    return r ? { run: r, plan: p } : null;
  }, [selectedRun, st]);

  if (traceRun) return <RunTrace run={traceRun.run} plan={traceRun.plan} st={st} onBack={() => openRun(null)} />;
  if (mode === 'compose')
    return (
      <Composer
        onDone={(name) => {
          setMode('list');
          setSubmitted(name);
          if (name) setOpenJob(name);
        }}
      />
    );

  const jobs = [...st.jobs].sort((a, b) => b.spec.workload.priority - a.spec.workload.priority || a.name.localeCompare(b.name));
  return (
    <div>
      <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 600 }}>OrbitalJobs</div>
          <div className="muted" style={{ fontSize: 11.5 }}>
            {plan.stats.placed} runs placed · {plan.stats.unplaced} unplaced · {plan.stats.late} late · solved in {plan.stats.computeMs} ms
          </div>
        </div>
        <button className="btn primary" onClick={() => setMode('compose')}>
          <Plus width={13} height={13} /> New job
        </button>
      </div>
      {submitted && st.proposal && <SubmitResult jobName={submitted} st={st} />}
      {jobs.map((j) => (
        <JobRow key={j.name} job={j} plan={plan} st={st} open={openJob === j.name} onToggle={() => setOpenJob(openJob === j.name ? null : j.name)} />
      ))}
      {jobs.length === 0 && <div className="empty">No jobs yet. Submit one from a template.</div>}
    </div>
  );
}
