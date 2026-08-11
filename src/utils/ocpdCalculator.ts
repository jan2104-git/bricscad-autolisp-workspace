import { OcpdCalculationInputs, OcpdCalculationOutputs } from '../types/nec';

/**
 * NEC 240.6(A) Standard Ampere Ratings for Fuses and Fixed-Trip Circuit Breakers
 */
export const STANDARD_OCPD_RATINGS = [
  15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100,
  110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600,
  700, 800, 1000, 1200, 1600, 2000, 2500, 3000, 4000, 5000, 6000
];

/**
 * Finds the next standard OCPD rating per NEC 240.6(A) >= minAmps
 */
export function getNextStandardOcpdRating(minAmps: number): number {
  const rating = STANDARD_OCPD_RATINGS.find(r => r >= minAmps);
  return rating || STANDARD_OCPD_RATINGS[STANDARD_OCPD_RATINGS.length - 1];
}

/**
 * OCPD Load Calculation — two equipment types share the same Power/Current formula shape,
 * differing only in whether the load is aggregated across NO. OF CHARGERS. Both the feeder
 * (Distribution Panel) and the single charger's own branch circuit are sized off the same
 * NEC 625.41 rule (overcurrent device/conductors not less than 125% of maximum load) — 1.25 is
 * applied to the WHOLE current/power result, never partway through:
 *
 * EV Distribution Panel (aggregate, feeds multiple chargers) [PER 625.41]:
 *   =((MAX CHARGER POWER (kVA) X NO. OF CHARGERS)/(V X 1.732)) X 1.25
 *   =(CHARGER RATED CURRENT (A) X NO. OF CHARGERS) X 1.25
 *
 * EV Charger (single charger's own branch circuit, no charger-count multiplier) [PER 625.41]:
 *   =((MAX CHARGER POWER (kVA))/(V X 1.732)) X 1.25
 *   =(CHARGER RATED CURRENT (A)) X 1.25
 *
 * MAX CHARGER POWER is entered/stored in VA (maxChargerPowerVa) for the actual math — only the
 * printed formula text above scales it to kVA for readability (e.g. 266000 -> "266kVA"), matching
 * how this reads on a real engineering calc sheet.
 */
export function calculateOcpd(inputs: OcpdCalculationInputs): OcpdCalculationOutputs {
  const {
    tagId = 'EV DISTRIBUTION PANEL',
    equipmentType = 'EV Distribution Panel',
    inputMode = 'Current',
    maxChargerPowerVa = 19200,
    chargerCurrentAmps = 40,
    numChargers = 2,
    voltage = 480,
    isThreePhase = true,
    continuousFactor = 1.25,
    specifiedRatingAmps
  } = inputs;

  const isPanel = equipmentType === 'EV Distribution Panel';
  // The panel aggregates every charger's load; a single charger's own branch circuit doesn't.
  const effectiveChargerCount = isPanel ? numChargers : 1;

  const defaultCodeRef = '625.41';
  const codeReference = inputs.codeReference && inputs.codeReference.trim() ? inputs.codeReference.trim() : defaultCodeRef;

  let totalApparentPowerVa = 0;
  let totalLoadCurrentAmps = 0;
  let totalMinRequiredAmps = 0;

  const phaseFactor = isThreePhase !== false ? 1.732 : 1.0;

  const panelTagHeader = isPanel
    ? (tagId.trim().toUpperCase().includes('PANEL')
        ? `OCPD FOR ${tagId.trim().toUpperCase()}:`
        : `OCPD FOR ${tagId.trim().toUpperCase()} DISTRIBUTION PANEL:`)
    : `OCPD FOR EV CHARGER:`;

  if (inputMode === 'Current') {
    totalLoadCurrentAmps = chargerCurrentAmps * effectiveChargerCount;
    totalMinRequiredAmps = totalLoadCurrentAmps * continuousFactor;
    const denominator = voltage * phaseFactor;
    totalApparentPowerVa = totalLoadCurrentAmps * denominator;
  } else {
    totalApparentPowerVa = maxChargerPowerVa * effectiveChargerCount;
    const denominator = voltage * phaseFactor;
    totalLoadCurrentAmps = denominator > 0 ? totalApparentPowerVa / denominator : 0;
    totalMinRequiredAmps = totalLoadCurrentAmps * continuousFactor;
  }

  // Recommended standard breaker rating per NEC 240.6(A)
  const recommendedStandardAmpacity = getNextStandardOcpdRating(totalMinRequiredAmps);

  // Selected OCPD rating
  const selectedAmpacity = specifiedRatingAmps && specifiedRatingAmps > 0
    ? specifiedRatingAmps
    : recommendedStandardAmpacity;

  const isSufficient = selectedAmpacity >= totalMinRequiredAmps;
  const statusText = isSufficient
    ? `SUFFICIENT (${selectedAmpacity}A OCPD ≥ ${totalMinRequiredAmps.toFixed(2)}A Required)`
    : `INSUFFICIENT (${selectedAmpacity}A Breaker < ${totalMinRequiredAmps.toFixed(2)}A Required)`;

  const minAmpsStr = (Math.round(totalMinRequiredAmps * 100) / 100).toFixed(2);
  const voltageStr = voltage.toString();
  const phaseFactorStr = isThreePhase !== false ? '1.732' : '1.0';
  // Displayed in kVA (matching how MAX CHARGER POWER reads on a real engineering calc sheet) even
  // though maxChargerPowerVa itself stays in VA for the actual math — only the printed formula
  // text is scaled, e.g. 266000 -> "266kVA".
  const maxChargerPowerKvaStr = (maxChargerPowerVa / 1000).toString();

  let formulaTemplateLine = '';
  let calculatedValuesLine = '';

  if (inputMode === 'Current') {
    if (isPanel) {
      formulaTemplateLine = `=(CHARGER RATED CURRENT (A) X NO. OF CHARGERS) X ${continuousFactor} [PER ${codeReference}]`;
      calculatedValuesLine = `=(${chargerCurrentAmps} X ${effectiveChargerCount}) X ${continuousFactor} = ${minAmpsStr}A = ${selectedAmpacity}A OCPD LOAD CALCULATIONS`;
    } else {
      formulaTemplateLine = `=(CHARGER RATED CURRENT (A)) X ${continuousFactor} [PER ${codeReference}]`;
      calculatedValuesLine = `=(${chargerCurrentAmps}) X ${continuousFactor} = ${minAmpsStr}A = ${selectedAmpacity}A OCPD`;
    }
  } else {
    if (isPanel) {
      formulaTemplateLine = `=((MAX CHARGER POWER (kVA) X NO. OF CHARGERS)/(${voltageStr} X ${phaseFactorStr})) X ${continuousFactor} [PER ${codeReference}]`;
      calculatedValuesLine = `=((${maxChargerPowerKvaStr}kVA X ${effectiveChargerCount})/(${voltageStr} X ${phaseFactorStr})) X ${continuousFactor} = ${minAmpsStr}A = ${selectedAmpacity}A OCPD LOAD CALCULATIONS`;
    } else {
      formulaTemplateLine = `=((MAX CHARGER POWER (kVA))/(${voltageStr} X ${phaseFactorStr})) X ${continuousFactor} [PER ${codeReference}]`;
      calculatedValuesLine = `=((${maxChargerPowerKvaStr}kVA)/(${voltageStr} X ${phaseFactorStr})) X ${continuousFactor} = ${minAmpsStr}A = ${selectedAmpacity}A OCPD`;
    }
  }

  const plainSummaryText = `${panelTagHeader}
${formulaTemplateLine}
${calculatedValuesLine}`;

  const formattedMText = `{\\fVerdana|b1|i0|c0|p34;\\L${panelTagHeader}\\l}
${formulaTemplateLine}
${calculatedValuesLine}`;

  return {
    totalApparentPowerVa,
    totalLoadCurrentAmps,
    continuousComponentAmps: totalMinRequiredAmps,
    nonContinuousComponentAmps: 0,
    totalMinRequiredAmps,
    recommendedStandardAmpacity,
    selectedAmpacity,
    isSufficient,
    statusText,
    formattedMText,
    plainSummaryText
  };
}
