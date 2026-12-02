import { useState } from "react";
import { saveManualHardwareProfile } from "../../services/hardwareProfiler";

/**
 * Manual hardware entry (Section 16) — always available, independent of
 * whether auto-detection found anything. Every field is optional; a blank
 * field stays "Unknown" rather than falling back to a guess, matching the
 * same honesty rule the auto-detected profile follows. Submitting overrides
 * whatever profile (auto-detected or a previous manual entry) Scholar was
 * using for local-model recommendations — see saveManualHardwareProfile's
 * own doc comment for why that's a deliberate override, not a second,
 * blended profile.
 */
const RAM_PRESETS_GB = [8, 16, 24, 32, 64] as const;

export default function ManualHardwareForm({ onSaved }: { onSaved: () => void }) {
  const [os, setOs] = useState("");
  const [cpuCores, setCpuCores] = useState("");
  const [architecture, setArchitecture] = useState("");
  const [ramGb, setRamGb] = useState("");
  const [gpuInfo, setGpuInfo] = useState("");
  const [hasAcceleratedGpu, setHasAcceleratedGpu] = useState(false);
  const [vramGb, setVramGb] = useState("");
  const [storageFreeGb, setStorageFreeGb] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const hasAnyField =
    hasAcceleratedGpu ||
    [os, cpuCores, architecture, ramGb, gpuInfo, vramGb, storageFreeGb].some((v) => v.trim() !== "");

  async function handleSave() {
    setSaving(true);
    setSaved(false);
    try {
      const resolvedGpu = gpuInfo.trim() || (hasAcceleratedGpu ? "Dedicated GPU / Apple Silicon" : "");
      await saveManualHardwareProfile({
        os: os.trim() || undefined,
        cpuCores: cpuCores.trim() ? Number(cpuCores) : undefined,
        architecture: architecture.trim() || undefined,
        ramGb: ramGb.trim() ? Number(ramGb) : undefined,
        gpuInfo: resolvedGpu || undefined,
        vramGb: vramGb.trim() ? Number(vramGb) : undefined,
        storageFreeGb: storageFreeGb.trim() ? Number(storageFreeGb) : undefined,
      });
      setSaved(true);
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  const inputClass =
    "w-full rounded-[var(--radius-sm)] border border-[color:var(--border-control)] bg-[color:var(--surface-inset)] px-2.5 py-1.5 text-sm text-[color:var(--text-primary)]";
  const labelClass = "text-xs font-medium text-[color:var(--text-secondary)]";

  return (
    <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">
      <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">Enter your hardware manually</h3>
      <p className="mt-1 text-xs text-[color:var(--text-muted)]">
        Browsers cap reported memory at 8 GB. Pick your real RAM to get accurate local model recommendations.
      </p>

      <div className="mt-3 space-y-3">
        <div>
          <span className={labelClass}>Quick RAM presets</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Quick RAM presets">
            {RAM_PRESETS_GB.map((gb) => {
              const active = ramGb.trim() === String(gb);
              return (
                <button
                  key={gb}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRamGb(String(gb))}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "border-[color:var(--accent-solid)] bg-[color:var(--accent-subtle,transparent)] text-[color:var(--accent-solid)]"
                      : "border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
                  }`}
                >
                  {gb === 64 ? "64+ GB" : `${gb} GB`}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
          <div>
            <label className={labelClass} htmlFor="hw-ram">RAM (GB)</label>
            <input
              id="hw-ram"
              type="number"
              min="0"
              placeholder="e.g. 16"
              value={ramGb}
              onChange={(e) => setRamGb(e.target.value)}
              className={`mt-1 ${inputClass}`}
            />
          </div>

          <label className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-3 py-2 text-xs font-medium text-[color:var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={hasAcceleratedGpu}
              onChange={(e) => setHasAcceleratedGpu(e.target.checked)}
              className="rounded border-[color:var(--border-control)]"
            />
            <span>Dedicated GPU or Apple Silicon</span>
          </label>
        </div>

        <details className="rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] px-3 py-2">
          <summary className="cursor-pointer select-none text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]">
            More hardware details (optional)
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass} htmlFor="hw-os">Operating system</label>
              <input id="hw-os" value={os} onChange={(e) => setOs(e.target.value)} placeholder="e.g. macOS 15" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className={labelClass} htmlFor="hw-arch">Architecture</label>
              <input id="hw-arch" value={architecture} onChange={(e) => setArchitecture(e.target.value)} placeholder="e.g. arm64" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className={labelClass} htmlFor="hw-cores">CPU cores</label>
              <input id="hw-cores" type="number" min="1" value={cpuCores} onChange={(e) => setCpuCores(e.target.value)} className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className={labelClass} htmlFor="hw-gpu">GPU model</label>
              <input id="hw-gpu" value={gpuInfo} onChange={(e) => setGpuInfo(e.target.value)} placeholder="e.g. RTX 4070" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className={labelClass} htmlFor="hw-vram">
                VRAM (GB) <span className="font-normal text-[color:var(--text-muted)]">— if known</span>
              </label>
              <input id="hw-vram" type="number" min="0" value={vramGb} onChange={(e) => setVramGb(e.target.value)} placeholder="Most people don't know this" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className={labelClass} htmlFor="hw-storage">Free storage (GB)</label>
              <input id="hw-storage" type="number" min="0" value={storageFreeGb} onChange={(e) => setStorageFreeGb(e.target.value)} className={`mt-1 ${inputClass}`} />
            </div>
          </div>
        </details>
      </div>

      {saved && <p role="status" className="mt-3 text-xs text-[color:var(--state-success)]">Saved. Recommendations above now use your entry.</p>}

      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={saving || !hasAnyField}
        className="mt-3 rounded-[var(--radius-sm)] border border-[color:var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] disabled:opacity-60 cursor-pointer"
      >
        {saving ? "Saving…" : "Save my hardware"}
      </button>
    </section>
  );
}
