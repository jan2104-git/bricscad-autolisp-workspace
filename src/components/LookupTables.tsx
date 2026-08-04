import React, { useState } from 'react';
import { Search, BookOpen } from 'lucide-react';
import {
  tempCorrectionTable,
  conduitFillTable,
  copperAmpacityTable,
  aluminumAmpacityTable,
  equipmentGroundTable,
  groundingElectrodeTable
} from '../utils/necTables';

interface LookupTablesProps {
  currentTemp?: number;
  currentConductors?: number;
  currentMaterial?: 'Copper' | 'Aluminum';
  currentSize?: string;
}

export default function LookupTables({
  currentTemp,
  currentConductors,
  currentMaterial,
  currentSize
}: LookupTablesProps) {
  const [activeTab, setActiveTab] = useState<'temp' | 'fill' | 'ampacity' | 'ground' | 'gec'>('ampacity');
  const [ampMaterial, setAmpMaterial] = useState<'Copper' | 'Aluminum'>(currentMaterial || 'Copper');
  const [searchQuery, setSearchQuery] = useState('');

  const activeAmpacityTable = ampMaterial === 'Copper' ? copperAmpacityTable : aluminumAmpacityTable;
  const filteredAmpacityTable = activeAmpacityTable.filter(row =>
    row.size.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="bg-surface-2 border border-border rounded-2xl overflow-hidden shadow-2xl" id="nec-reference-panel">
      {/* Header */}
      <div className="bg-surface-2 px-4 py-3 border-b border-border flex items-center justify-between">
        <h3 className="text-xs font-mono font-bold text-ink uppercase tracking-wider flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-ok" />
          NEC Code Tables & Reference Standards
        </h3>
      </div>

      <div className="flex">
        {/* Tab Headers — vertical nav */}
        <div className="w-40 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border">
          {([
            ['ampacity', 'Ampacities (310.16)'],
            ['temp', 'Temp Correction'],
            ['fill', 'Conduit Fill'],
            ['ground', 'EGC (250.122)'],
            ['gec', 'GEC (250.66)'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`px-2.5 py-1.5 pl-2 text-left text-[11px] font-mono font-bold rounded-lg transition-all border border-border ${
                activeTab === key
                  ? 'bg-accent-tint text-accent'
                  : 'bg-surface-2 text-ink-muted hover:text-ink'
              }`}
              style={{ borderLeft: activeTab === key ? '3px solid var(--accent)' : undefined }}
            >
              {label}
            </button>
          ))}
        </div>

      {/* Tab Contents */}
      <div className="p-4 flex-1 min-w-0 overflow-x-auto">
        {/* Ampacities Tab */}
        {activeTab === 'ampacity' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex bg-surface-2 p-1 rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setAmpMaterial('Copper')}
                  className={`px-3 py-1 text-xs font-mono font-bold rounded ${
                    ampMaterial === 'Copper' ? 'bg-surface-2 text-gold' : 'text-ink-muted'
                  }`}
                >
                  Copper
                </button>
                <button
                  type="button"
                  onClick={() => setAmpMaterial('Aluminum')}
                  className={`px-3 py-1 text-xs font-mono font-bold rounded ${
                    ampMaterial === 'Aluminum' ? 'bg-surface-2 text-accent' : 'text-ink-muted'
                  }`}
                >
                  Aluminum
                </button>
              </div>
              <div className="relative flex-1 max-w-xs">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-surface-2 border border-border rounded-lg text-xs font-mono text-ink focus:outline-none focus:border-ok"
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-border rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-surface-2 text-ink-muted sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-border">Conductor Size</th>
                    <th className="p-2 border-b border-border text-right">60°C</th>
                    <th className="p-2 border-b border-border text-right text-ok font-bold">75°C (Terminal)</th>
                    <th className="p-2 border-b border-border text-right">90°C (Base)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 bg-surface-2/50">
                  {filteredAmpacityTable.map((row) => (
                    <tr
                      key={row.size}
                      className={`hover:bg-surface-2/40 transition-colors ${
                        currentSize === row.size && ampMaterial === currentMaterial ? 'bg-ok-tint/40 text-ok font-bold' : 'text-ink'
                      }`}
                    >
                      <td className="p-2">{row.size}</td>
                      <td className="p-2 text-right font-mono text-ink-muted">{row.amp60 ?? '-'} A</td>
                      <td className="p-2 text-right font-mono text-ok font-bold">{row.amp75} A</td>
                      <td className="p-2 text-right font-mono text-ink-muted">{row.amp90} A</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Temperature Correction Tab */}
        {activeTab === 'temp' && (
          <div className="space-y-2">
            <p className="text-[11px] font-mono text-ink-muted">
              NEC Table 310.15(B)(1) Temperature Correction Factors based on 30°C Ambient.
            </p>
            <div className="overflow-x-auto border border-border rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-surface-2 text-ink-muted sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-border">Ambient Temp (°C)</th>
                    <th className="p-2 border-b border-border text-right">Factor (x)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 bg-surface-2/50">
                  {tempCorrectionTable.map((row, idx) => {
                    const tempText = row.minTemp === -Infinity
                      ? `≤ ${row.maxTemp}°C`
                      : row.maxTemp === Infinity
                      ? `> 80°C`
                      : `${row.minTemp} – ${row.maxTemp}°C`;
                    
                    const isMatched = currentTemp !== undefined && (
                      (row.minTemp === -Infinity && currentTemp <= row.maxTemp) ||
                      (row.maxTemp === Infinity && currentTemp > 80) ||
                      (currentTemp > row.minTemp - 1 && currentTemp <= row.maxTemp)
                    );

                    return (
                      <tr
                        key={idx}
                        className={`hover:bg-surface-2/40 transition-colors ${
                          isMatched ? 'bg-ok-tint/40 text-ok font-bold' : 'text-ink'
                        }`}
                      >
                        <td className="p-2">{tempText}</td>
                        <td className="p-2 text-right font-mono font-bold text-ok">{row.factor.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Conduit Fill Tab */}
        {activeTab === 'fill' && (
          <div className="space-y-2">
            <p className="text-[11px] font-mono text-ink-muted">
              NEC Table 310.15(C)(1) Conduit Fill Adjustment Factors for current-carrying conductors.
            </p>
            <div className="overflow-x-auto border border-border rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-surface-2 text-ink-muted sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-border">Number of Conductors</th>
                    <th className="p-2 border-b border-border text-right">Adjustment Factor (y)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 bg-surface-2/50">
                  {conduitFillTable.map((row, idx) => {
                    const condText = row.maxConductors === Infinity
                      ? `41 and above`
                      : `${row.minConductors} – ${row.maxConductors}`;

                    const isMatched = currentConductors !== undefined && (
                      currentConductors >= row.minConductors && currentConductors <= row.maxConductors
                    );

                    return (
                      <tr
                        key={idx}
                        className={`hover:bg-surface-2/40 transition-colors ${
                          isMatched ? 'bg-ok-tint/40 text-ok font-bold' : 'text-ink'
                        }`}
                      >
                        <td className="p-2">{condText}</td>
                        <td className="p-2 text-right font-mono font-bold text-ok">{(row.factor * 100).toFixed(0)}% ({row.factor.toFixed(2)})</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Equipment Grounding Conductor Tab */}
        {activeTab === 'ground' && (
          <div className="space-y-2">
            <p className="text-[11px] font-mono text-ink-muted">
              NEC Table 250.122 Minimum Size Equipment Grounding Conductors.
            </p>
            <div className="overflow-x-auto border border-border rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-surface-2 text-ink-muted sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-border">Rating of OCPD (A)</th>
                    <th className="p-2 border-b border-border text-right">Copper Wire Size</th>
                    <th className="p-2 border-b border-border text-right">Aluminum Wire Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 bg-surface-2/50">
                  {equipmentGroundTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-surface-2/40 text-ink transition-colors">
                      <td className="p-2 font-bold text-ink">{row.ampacity} A</td>
                      <td className="p-2 text-right font-mono text-ok">{row.copperSize}</td>
                      <td className="p-2 text-right font-mono text-sky-600 dark:text-sky-300">{row.aluminumSize}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Grounding Electrode Conductor Tab */}
        {activeTab === 'gec' && (
          <div className="space-y-2">
            <p className="text-[11px] font-mono text-ink-muted">
              NEC Table 250.66 Grounding Electrode Conductor for AC Systems.
            </p>
            <div className="overflow-x-auto border border-border rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-surface-2 text-ink-muted sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-border">Service Conductor (Cu)</th>
                    <th className="p-2 border-b border-border">Service Conductor (Al)</th>
                    <th className="p-2 border-b border-border text-right">Cu GEC</th>
                    <th className="p-2 border-b border-border text-right">Al GEC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 bg-surface-2/50">
                  {groundingElectrodeTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-surface-2/40 text-ink transition-colors">
                      <td className="p-2 text-ink">{row.copperUnloaded}</td>
                      <td className="p-2 text-ink-muted">{row.aluminumUnloaded}</td>
                      <td className="p-2 text-right font-mono text-ok font-bold">{row.copperGec}</td>
                      <td className="p-2 text-right font-mono text-sky-600 dark:text-sky-300 font-bold">{row.aluminumGec}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
