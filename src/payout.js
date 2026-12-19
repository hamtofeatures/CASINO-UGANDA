// Shared payout math. Every game screen and every settlement path must use
// these, so the UI preview always matches the credited amount exactly:
// gross = floor(stake × mult), then the platform charge takes
// floor(profit × RAKE) off the gross — a win can therefore never pay below
// the stake. Set PLATFORM_RAKE_PCT=0 to disable the charge.
const RAKE = Math.min(50, Math.max(0, Number(process.env.PLATFORM_RAKE_PCT ?? 10))) / 100;

const gross = (stake, mult) => Math.floor(stake * mult);

// Exact for ratio multipliers such as dice (99 / winChance). floor(stake ×
// (99 / chance)) multiplies by a rounded float and pays 1 UGX short whenever
// stake × 99 ÷ chance is a whole number (~0.13% of wins).
const grossRatio = (stake, num, den) => Math.floor((stake * num) / den);

const net = (stake, mult) => {
  const g = gross(stake, mult);
  return g - Math.floor(Math.max(0, g - stake) * RAKE);
};

module.exports = { RAKE, gross, grossRatio, net };
