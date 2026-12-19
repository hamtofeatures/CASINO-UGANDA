// Shared payout math. Every game screen and every settlement path must use
// these, so the UI preview always matches the credited amount exactly:
// gross = floor(stake × mult), then the platform charge takes
// floor(profit × RAKE) off the gross — a win can therefore never pay below
// the stake. Set PLATFORM_RAKE_PCT=0 to disable the charge.
const RAKE = Math.min(50, Math.max(0, Number(process.env.PLATFORM_RAKE_PCT ?? 10))) / 100;

const gross = (stake, mult) => Math.floor(stake * mult);

const net = (stake, mult) => {
  const g = gross(stake, mult);
  return g - Math.floor(Math.max(0, g - stake) * RAKE);
};

module.exports = { RAKE, gross, net };
