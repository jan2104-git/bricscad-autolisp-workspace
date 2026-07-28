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
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl" id="nec-reference-panel">
      {/* Header */}
      <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <h3 className="text-xs font-mono font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-emerald-400" />
          NEC Code Tables & Reference Standards
        </h3>
      </div>

      {/* Tab Headers */}
      <div className="flex border-b border-slate-800 bg-slate-950 p-1.5 gap-1.5 overflow-x-auto scrollbar-none whitespace-nowrap">
        <button
          type="button"
          onClick={() => setActiveTab('ampacity')}
          className={`flex-1 py-1.5 px-3 text-[11px] font-mono font-bold rounded-lg transition-all ${
            activeTab === 'ampacity'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/50'
          }`}
        >
          Ampacities (310.16)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('temp')}
          className={`flex-1 py-1.5 px-3 text-[11px] font-mono font-bold rounded-lg transition-all ${
            activeTab === 'temp'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/50'
          }`}
        >
          Temp Correction
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('fill')}
          className={`flex-1 py-1.5 px-3 text-[11px] font-mono font-bold rounded-lg transition-all ${
            activeTab === 'fill'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/50'
          }`}
        >
          Conduit Fill
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ground')}
          className={`flex-1 py-1.5 px-3 text-[11px] font-mono font-bold rounded-lg transition-all ${
            activeTab === 'ground'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/50'
          }`}
        >
          EGC (250.122)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('gec')}
          className={`flex-1 py-1.5 px-3 text-[11px] font-mono font-bold rounded-lg transition-all ${
            activeTab === 'gec'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/50'
          }`}
        >
          GEC (250.66)
        </button>
      </div>

      {/* Tab Contents */}
      <div className="p-4">
        {/* Ampacities Tab */}
        {activeTab === 'ampacity' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800">
                <button
                  type="button"
                  onClick={() => setAmpMaterial('Copper')}
                  className={`px-3 py-1 text-xs font-mono font-bold rounded ${
                    ampMaterial === 'Copper' ? 'bg-slate-800 text-amber-400' : 'text-slate-400'
                  }`}
                >
                  Copper
                </button>
                <button
                  type="button"
                  onClick={() => setAmpMaterial('Aluminum')}
                  className={`px-3 py-1 text-xs font-mono font-bold rounded ${
                    ampMaterial === 'Aluminum' ? 'bg-slate-800 text-sky-400' : 'text-slate-400'
                  }`}
                >
                  Aluminum
                </button>
              </div>
              <div className="relative flex-1 max-w-xs">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  placeholder="Filter size..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-slate-800">Conductor Size</th>
                    <th className="p-2 border-b border-slate-800 text-right">60°C</th>
                    <th className="p-2 border-b border-slate-800 text-right text-emerald-400 font-bold">75°C (Terminal)</th>
                    <th className="p-2 border-b border-slate-800 text-right">90°C (Base)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 bg-slate-900/50">
                  {filteredAmpacityTable.map((row) => (
                    <tr
                      key={row.size}
                      className={`hover:bg-slate-800/40 transition-colors ${
                        currentSize === row.size && ampMaterial === currentMaterial ? 'bg-emerald-950/40 text-emerald-300 font-bold' : 'text-slate-300'
                      }`}
                    >
                      <td className="p-2">{row.size}</td>
                      <td className="p-2 text-right font-mono text-slate-400">{row.amp60 ?? '-'} A</td>
                      <td className="p-2 text-right font-mono text-emerald-300 font-bold">{row.amp75} A</td>
                      <td className="p-2 text-right font-mono text-slate-400">{row.amp90} A</td>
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
            <p className="text-[11px] font-mono text-slate-400">
              NEC Table 310.15(B)(1) Temperature Correction Factors based on 30°C Ambient.
            </p>
            <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-slate-800">Ambient Temp (°C)</th>
                    <th className="p-2 border-b border-slate-800 text-right">Factor (x)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 bg-slate-900/50">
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
                        className={`hover:bg-slate-800/40 transition-colors ${
                          isMatched ? 'bg-emerald-950/40 text-emerald-300 font-bold' : 'text-slate-300'
                        }`}
                      >
                        <td className="p-2">{tempText}</td>
                        <td className="p-2 text-right font-mono font-bold text-emerald-400">{row.factor.toFixed(2)}</td>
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
            <p className="text-[11px] font-mono text-slate-400">
              NEC Table 310.15(C)(1) Conduit Fill Adjustment Factors for current-carrying conductors.
            </p>
            <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-slate-800">Number of Conductors</th>
                    <th className="p-2 border-b border-slate-800 text-right">Adjustment Factor (y)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 bg-slate-900/50">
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
                        className={`hover:bg-slate-800/40 transition-colors ${
                          isMatched ? 'bg-emerald-950/40 text-emerald-300 font-bold' : 'text-slate-300'
                        }`}
                      >
                        <td className="p-2">{condText}</td>
                        <td className="p-2 text-right font-mono font-bold text-emerald-400">{(row.factor * 100).toFixed(0)}% ({row.factor.toFixed(2)})</td>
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
            <p className="text-[11px] font-mono text-slate-400">
              NEC Table 250.122 Minimum Size Equipment Grounding Conductors.
            </p>
            <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-slate-800">Rating of OCPD (A)</th>
                    <th className="p-2 border-b border-slate-800 text-right">Copper Wire Size</th>
                    <th className="p-2 border-b border-slate-800 text-right">Aluminum Wire Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 bg-slate-900/50">
                  {equipmentGroundTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40 text-slate-300 transition-colors">
                      <td className="p-2 font-bold text-slate-200">{row.ampacity} A</td>
                      <td className="p-2 text-right font-mono text-emerald-300">{row.copperSize}</td>
                      <td className="p-2 text-right font-mono text-sky-300">{row.aluminumSize}</td>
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
            <p className="text-[11px] font-mono text-slate-400">
              NEC Table 250.66 Grounding Electrode Conductor for AC Systems.
            </p>
            <div className="overflow-x-auto border border-slate-800 rounded-lg max-h-[300px]">
              <table className="w-full text-xs font-mono text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="p-2 border-b border-slate-800">Service Conductor (Cu)</th>
                    <th className="p-2 border-b border-slate-800">Service Conductor (Al)</th>
                    <th className="p-2 border-b border-slate-800 text-right">Cu GEC</th>
                    <th className="p-2 border-b border-slate-800 text-right">Al GEC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50 bg-slate-900/50">
                  {groundingElectrodeTable.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40 text-slate-300 transition-colors">
                      <td className="p-2 text-slate-300">{row.copperUnloaded}</td>
                      <td className="p-2 text-slate-400">{row.aluminumUnloaded}</td>
                      <td className="p-2 text-right font-mono text-emerald-300 font-bold">{row.copperGec}</td>
                      <td className="p-2 text-right font-mono text-sky-300 font-bold">{row.aluminumGec}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
