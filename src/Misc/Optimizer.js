import * as glob from './Globals.js';
import {
	speedBreakpoints, getSpeedSpec, getQBReloadTime, getENSupplyEfficiency,
	getRechargeDelays, timeToRecoverEnergy, getAttitudeRecovery, getTargetTracking
} from './ACFormulas.js';

/***************************************************************************************/

// Parts optimizer logic. The optimizer searches head × core × arms × legs × booster ×
// generator combinations and keeps those that satisfy the user's constraints. All stats
// are computed with the same formulas used by the build section (ACFormulas.js).
//
// The search is streaming: only the best `maxResults` combinations are kept in memory, so
// the memory footprint does not depend on how many combinations are valid. Because the
// score normalizes every stat over the set of valid combinations, the search runs in two
// passes: the first one collects the min/max of each scored stat, the second one scores
// the combinations and keeps the best ones.

function partsOfKind(kind) {
	return glob.partsData
		.filter(part => part['Kind'] === kind && part['Name'] !== '(NOTHING)')
		.sort((a, b) => a['DefaultOrdering'] - b['DefaultOrdering']);
}

function sortByDefaultOrdering(list) {
	list.sort((a, b) => (a['DefaultOrdering'] ?? Infinity) - (b['DefaultOrdering'] ?? Infinity));
	return list;
}

// Slot-legal unit lists ordered like the build section: (NOTHING) first, then parts by
// DefaultOrdering. Back slots list dedicated back units before arm units usable on the
// back, mirroring the build section's two subslots.
function unitsForSlot(slot) {
	const subslots = ['rightBack', 'leftBack'].includes(slot) ? [0, 1] : [0];
	const units = subslots.flatMap(
		subslot => sortByDefaultOrdering(
			glob.getPartIdsForSlot(slot, subslot).map(id => glob.partsData[id])
		).filter(part => part['ID'] !== glob.noneUnit['ID'])
	);
	return [glob.noneUnit, ...units];
}

export const headList = partsOfKind('Head');
export const coreList = partsOfKind('Core');
export const armsList = partsOfKind('Arms');
export const legsList = partsOfKind('Legs');
export const boosterList = partsOfKind('Booster');
export const fcsList = partsOfKind('FCS');
export const generatorList = partsOfKind('Generator');

export const unitLists = {
	rightArm: unitsForSlot('rightArm'),
	leftArm: unitsForSlot('leftArm'),
	rightBack: unitsForSlot('rightBack'),
	leftBack: unitsForSlot('leftBack')
};

export const legTypeList = ['Bipedal', 'Reverse-Joint', 'Tetrapod', 'Tank'];

const noneExpansion = glob.partsData.find(
	part => part['Kind'] === 'Expansion' && part['Name'] === '(NOTHING)'
);

export const maxResults = 100;

/***************************************************************************************/

// Stats computed for every combination, with the same names used in the build section.
// `better` tells which direction is preferable: it is used for scoring and for the default
// sorting direction of the results table. Stats that don't appear in the build section
// have an explanation.
export const statSpecs = {
	EffectiveAPAvg: {better: 'high'},
	AP: {better: 'high'},
	AttitudeStability: {better: 'high'},
	AttitudeRecovery: {better: 'high'},
	TargetTracking: {better: 'high'},
	MeleeSpecialization: {better: 'high'},
	RecoilControl: {better: 'high'},
	GroundedBoostSpeed: {better: 'high'},
	QBSpeed: {better: 'high'},
	QBReloadTime: {better: 'low'},
	MaxConsecutiveQB: {better: 'high'},
	UpwardSpeed: {better: 'high'},
	AssaultBoostSpeed: {better: 'high'},
	ABDistance: {better: 'high', info: 'Distance covered by assault boosting from full EN ' +
		'until EN runs out, without recharging (EN capacity / AB EN consumption ' + 
		'\u00d7 AB speed).'},
	MeleeQBCycles: {better: 'high', info: 'Number of melee attack + quick boost pairs ' + 
		'from full EN (EN capacity / (melee EN consumption + QB EN consumption)). Tank ' +
		'legs have no melee boost so this is 0 for them.'},
	JumpDistance: {better: 'high', info: 'Jump distance of the legs. Tank legs can\'t ' +
		'jump so this is 0 for them.'},
	ENCapacity: {better: 'high'},
	QBENRechargeTime: {better: 'low'},
	FullRechargeTime: {better: 'low'},
	FullRechargeTimeRedline: {better: 'low'},
	TotalWeight: {better: 'low'},
	LoadMargin: {better: 'high', info: 'Load limit - total load. Negative when overburdened.'},
	ArmsLoadMargin: {better: 'high', info: 'Arms load limit - total arms load. Negative ' +
		'when the arms are overburdened.'},
	ENMargin: {better: 'high', info: 'EN output - total EN load. Negative when the EN ' +
		'output is insufficient.'}
};
export const statKeys = Object.keys(statSpecs);
const statPos = Object.fromEntries(statKeys.map((key, pos) => [key, pos]));

// Constraints shown in the UI. Each one is a lower or upper bound on a stat and can be
// toggled on and off.
export const constraintSpecs = [
	{stat: 'TotalWeight', bound: 'max', default: 75000},
	{stat: 'EffectiveAPAvg', bound: 'min', default: 10000},
	{stat: 'AttitudeStability', bound: 'min', default: 1500},
	{stat: 'TargetTracking', bound: 'min', default: 100},
	{stat: 'MeleeSpecialization', bound: 'min', default: 100},
	{stat: 'RecoilControl', bound: 'min', default: 100},
	{stat: 'GroundedBoostSpeed', bound: 'min', default: 300},
	{stat: 'QBSpeed', bound: 'min', default: 350},
	{stat: 'QBReloadTime', bound: 'max', default: 1},
	{stat: 'MaxConsecutiveQB', bound: 'min', default: 5},
	{stat: 'UpwardSpeed', bound: 'min', default: 250},
	{stat: 'ABDistance', bound: 'min', default: 1000},
	{stat: 'MeleeQBCycles', bound: 'min', default: 3},
	{stat: 'JumpDistance', bound: 'min', default: 30},
	{stat: 'QBENRechargeTime', bound: 'max', default: 1},
	{stat: 'FullRechargeTime', bound: 'max', default: 3},
	{stat: 'FullRechargeTimeRedline', bound: 'max', default: 4},
	{stat: 'ENCapacity', bound: 'min', default: 3000}
];

// Stats that can be weighted in the score.
export const scoreStats = [
	'EffectiveAPAvg', 'AttitudeStability', 'AttitudeRecovery', 'TargetTracking',
	'GroundedBoostSpeed', 'QBSpeed', 'QBReloadTime', 'UpwardSpeed', 'AssaultBoostSpeed',
	'ENCapacity', 'FullRechargeTime', 'TotalWeight'
];

export const maxScoreWeight = 5;

// Columns of the results table: score, parts and then every stat
export const resultPartColumns = ['Head', 'Core', 'Arms', 'Legs', 'Booster', 'Generator'];
export const defaultResultColumns = ['Score', ...resultPartColumns, ...statKeys];

// Above this number of combinations the user is asked to confirm before searching
export const confirmationThreshold = 2000000;

/***************************************************************************************/

function partByName(name) {
	return glob.partsData.find(part => part['Name'] === name);
}

export function getDefaultOptimizerInputs() {
	return {
		// Optimizable parts: null means "Any" (search every part of that kind).
		parts: {head: null, core: null, arms: null, legs: null, booster: null, generator: null},
		legTypes: {'Bipedal': true, 'Reverse-Joint': true, 'Tetrapod': true, 'Tank': true},
		withinLimits: true,
		// Fixed equipment: (NOTHING) units and the OCELLUS FCS by default.
		equipment: {
			rightArm: glob.noneUnit['ID'],
			leftArm: glob.noneUnit['ID'],
			rightBack: glob.noneUnit['ID'],
			leftBack: glob.noneUnit['ID'],
			fcs: (partByName('IA-C01F: OCELLUS') || fcsList[0])['ID']
		},
		constraints: Object.fromEntries(constraintSpecs.map(
			spec => [spec.stat, {enabled: spec.stat === 'TotalWeight', value: spec.default}]
		)),
		weights: Object.fromEntries(scoreStats.map(
			stat => [stat, ['EffectiveAPAvg', 'AttitudeStability'].includes(stat) ? 1 : 0]
		))
	};
}

/***************************************************************************************/

export function resolveEquipmentParts(equipment) {
	return Object.fromEntries(
		Object.entries(equipment).map(([slot, id]) => [slot, glob.partsData[id]])
	);
}

// Builds the full 12-slot assembly for a result row so that a build link can be created
export function toAssembly(row, equipment) {
	const eq = resolveEquipmentParts(equipment);
	return {
		rightArm: eq.rightArm,
		leftArm: eq.leftArm,
		rightBack: eq.rightBack,
		leftBack: eq.leftBack,
		head: row.parts.head,
		core: row.parts.core,
		arms: row.parts.arms,
		legs: row.parts.legs,
		booster: row.parts.booster,
		fcs: eq.fcs,
		generator: row.parts.generator,
		expansion: noneExpansion
	};
}

/***************************************************************************************/

// Candidate lists after the filters that only depend on a single part. Used both for
// counting the combinations and for the search itself.
function getCandidates(inputs) {
	const {parts, legTypes, constraints} = inputs;
	const pick = (list, id) => id === null ? list : list.filter(p => p['ID'] === id);
	const minOf = stat => constraints[stat].enabled ? constraints[stat].value : -Infinity;

	const arms = pick(armsList, parts.arms).filter(
		p => p['MeleeSpecialization'] >= minOf('MeleeSpecialization') &&
			p['RecoilControl'] >= minOf('RecoilControl')
	);
	const legs = pick(legsList, parts.legs).filter(
		p => legTypes[p['LegType']] &&
			(constraints.JumpDistance.enabled ?
				(p['JumpDistance'] ?? -Infinity) >= constraints.JumpDistance.value : true)
	);

	return {
		head: pick(headList, parts.head),
		core: pick(coreList, parts.core),
		arms: arms,
		legs: legs,
		booster: pick(boosterList, parts.booster),
		generator: pick(generatorList, parts.generator)
	};
}

export function countCombinations(inputs) {
	const c = getCandidates(inputs);
	// Tank legs have no booster, so they don't multiply by the booster count
	const legsBoosters = c.legs.reduce(
		(acc, legs) => acc + (legs['LegType'] === 'Tank' ? 1 : c.booster.length),
		0
	);
	return c.head.length * c.core.length * c.arms.length * legsBoosters * c.generator.length;
}

/***************************************************************************************/

// Many stats depend on the total weight only through a multiplier, and weights are
// integers with a limited range, so these multipliers are memoized. This makes the search
// several times faster.
function memoizeInteger(fn, min, max) {
	let cache = null;
	return x => {
		if(!Number.isInteger(x) || x < min || x >= max)
			return fn(x);
		if(cache === null)
			cache = new Float64Array(max - min).fill(NaN);
		let val = cache[x - min];
		if(Number.isNaN(val)) {
			val = fn(x);
			cache[x - min] = val;
		}
		return val;
	};
}
const maxCachedWeight = 250000;

// getSpeedSpec with base 1 and no overload gives the weight multiplier alone
const speedWeightMultipliers = Object.fromEntries(
	Object.entries(speedBreakpoints).map(([key, [bpMult, bpOver]]) => [
		key,
		memoizeInteger(weight => getSpeedSpec(1, weight, 0, bpMult, bpOver), 0, maxCachedWeight)
	])
);
// Same as getSpeedSpec(base, weight, loadRatio, ...speedBreakpoints[key])
function getSpeedSpecFast(base, weight, loadRatio, key) {
	let multiplier = speedWeightMultipliers[key](weight);
	if(loadRatio > 1)
		multiplier *= glob.piecewiseLinear(loadRatio, speedBreakpoints[key][1]);
	return base * multiplier;
}

const getAttitudeRecoveryFast = memoizeInteger(getAttitudeRecovery, 0, maxCachedWeight);

// Same as getQBReloadTime(base, idealWeight, weight)
const qbReloadMultiplier = memoizeInteger(
	excessWeight => getQBReloadTime(1, 0, excessWeight), -maxCachedWeight, maxCachedWeight
);
function getQBReloadTimeFast(base, idealWeight, weight) {
	return base * qbReloadMultiplier(weight - idealWeight);
}

// Same as getENSupplyEfficiency(enOutput, enLoad), memoized on the EN margin
const supplyEfficiencyByMargin = memoizeInteger(
	margin => getENSupplyEfficiency(margin, 0), -20000, 20000
);
function getENSupplyEfficiencyFast(enOutput, enLoad) {
	return enLoad > enOutput ? getENSupplyEfficiency(enOutput, enLoad) :
		supplyEfficiencyByMargin(enOutput - enLoad);
}

// Computes all stats of a combination into `out` (indexed by statPos) and returns false if
// the combination exceeds the limits when `withinLimits` is set. Mirrors computeAllStats
// in ACStats.jsx.
function computeStats(out, frame, legs, booster, gen, eq) {
	const {core, arms} = frame;
	const isTank = legs['LegType'] === 'Tank';
	const src = isTank ? legs : booster;

	const generator = gen.part;
	const weight = frame.weight + legs['Weight'] + booster['Weight'] + generator['Weight'] +
		eq.weight;
	const legsLoad = weight - legs['Weight'];
	const loadRatio = legsLoad / legs['LoadLimit'];

	const enLoad = frame.enLoad + legs['ENLoad'] + booster['ENLoad'] + eq.enLoad;
	const enOutput = gen.enOutput;
	const supplyEff = getENSupplyEfficiencyFast(enOutput, enLoad);
	const delays = gen.delays;
	const capacity = generator['ENCapacity'];
	const qbENConsumption = src['QBENConsumption'] * (2 - core['BoosterEfficiencyAdj'] / 100.);

	let boostKey = 'boostGrounded';
	if(legs['Name'] === 'EL-TL-11 FORTALEZA')
		boostKey = 'boostGroundedFortaleza';
	else if(isTank)
		boostKey = 'boostGroundedTank';

	const baseBoostSpeed = isTank ? legs['HighSpeedPerf'] : booster['Thrust'] * 6 / 100.;
	const abSpeed = getSpeedSpecFast(src['ABThrust'] * 6 / 100., weight, loadRatio, 'assaultBoost');

	const ap = frame.ap + legs['AP'];
	const defenseSum = frame.defenseSum + legs['AntiKineticDefense'] +
		legs['AntiEnergyDefense'] + legs['AntiExplosiveDefense'];

	out[statPos.EffectiveAPAvg] = ap * defenseSum / 3000;
	out[statPos.AP] = ap;
	out[statPos.AttitudeStability] = frame.stability + legs['AttitudeStability'];
	out[statPos.AttitudeRecovery] = getAttitudeRecoveryFast(weight);
	out[statPos.TargetTracking] = frame.targetTracking;
	out[statPos.MeleeSpecialization] = arms['MeleeSpecialization'];
	out[statPos.RecoilControl] = arms['RecoilControl'];
	out[statPos.GroundedBoostSpeed] = getSpeedSpecFast(baseBoostSpeed, weight, loadRatio, boostKey);
	out[statPos.QBSpeed] = getSpeedSpecFast(src['QBThrust'] / 50., weight, loadRatio,
		'quickBoost');
	out[statPos.QBReloadTime] = getQBReloadTimeFast(src['QBReloadTime'],
		src['QBReloadIdealWeight'], weight);
	out[statPos.MaxConsecutiveQB] = Math.ceil(capacity / qbENConsumption);
	out[statPos.UpwardSpeed] = getSpeedSpecFast(src['UpwardThrust'] * 6 / 100, weight,
		loadRatio, 'upwards');
	out[statPos.AssaultBoostSpeed] = abSpeed;
	out[statPos.ABDistance] = src['ABENConsumption'] > 0 ?
		(capacity / src['ABENConsumption']) * abSpeed / 3.6 : 0;
	// Tank legs have no melee boost EN consumption
	out[statPos.MeleeQBCycles] = isTank ? 0 :
		capacity / (booster['MeleeAtkENConsump'] + qbENConsumption);
	out[statPos.JumpDistance] = legs['JumpDistance'] ?? 0;
	out[statPos.ENCapacity] = capacity;
	out[statPos.QBENRechargeTime] = src['QBJetDuration'] +
		timeToRecoverEnergy(qbENConsumption, supplyEff, delays.normal);
	out[statPos.FullRechargeTime] = timeToRecoverEnergy(capacity, supplyEff, delays.normal);
	out[statPos.FullRechargeTimeRedline] = timeToRecoverEnergy(
		capacity - generator['PostRecoveryENSupply'], supplyEff, delays.redline);
	out[statPos.TotalWeight] = weight;
	out[statPos.LoadMargin] = legs['LoadLimit'] - legsLoad;
	out[statPos.ArmsLoadMargin] = arms['ArmsLoadLimit'] - eq.armsLoad;
	out[statPos.ENMargin] = enOutput - enLoad;
}

// Turns enabled constraints into flat arrays for the inner loop
function compileConstraints(inputs) {
	const pos = [];
	const lo = [];
	const hi = [];
	for(const spec of constraintSpecs) {
		const c = inputs.constraints[spec.stat];
		if(!c.enabled)
			continue;
		pos.push(statPos[spec.stat]);
		lo.push(spec.bound === 'min' ? c.value : -Infinity);
		hi.push(spec.bound === 'max' ? c.value : Infinity);
	}
	if(inputs.withinLimits)
		for(const stat of ['LoadMargin', 'ArmsLoadMargin', 'ENMargin']) {
			pos.push(statPos[stat]);
			lo.push(0);
			hi.push(Infinity);
		}
	return {pos, lo, hi};
}

function satisfies(stats, cons) {
	for(let i = 0; i < cons.pos.length; i++) {
		const v = stats[cons.pos[i]];
		if(v < cons.lo[i] || v > cons.hi[i])
			return false;
	}
	return true;
}

// Calls `visit(stats, frame, legs, booster, generator)` for every combination that
// satisfies the constraints. Yields to the event loop regularly so that the UI can update
// and the search can be cancelled.
async function forEachValidCombination(inputs, onProgress, isCancelled, visit) {
	const c = getCandidates(inputs);
	const eqParts = resolveEquipmentParts(inputs.equipment);
	const eqList = Object.values(eqParts);
	const eq = {
		weight: glob.total(eqList.map(p => p['Weight'])),
		enLoad: glob.total(eqList.map(p => p['ENLoad'])),
		armsLoad: eqParts.rightArm['Weight'] + eqParts.leftArm['Weight']
	};
	const cons = compileConstraints(inputs);
	const stats = new Float64Array(statKeys.length);
	// Weight can only grow in the inner loops, so the frame can be skipped early if the
	// lightest legs/booster/generator would already exceed the weight limit.
	const maxWeight = inputs.constraints.TotalWeight.enabled ?
		inputs.constraints.TotalWeight.value : Infinity;
	const minWeight = list => Math.min(...list.map(p => p['Weight']));
	// (boosters are not counted because tank legs have none)
	const lightestRest = (c.legs.length ? minWeight(c.legs) : 0) +
		(c.generator.length ? minWeight(c.generator) : 0);

	// Generator values that only depend on the core are computed once
	const generatorsByCore = new Map(c.core.map(core => [
		core,
		c.generator.map(generator => ({
			part: generator,
			enOutput: Math.floor(generator['ENOutput'] * 0.01 * core['GeneratorOutputAdj']),
			delays: getRechargeDelays(generator, core)
		}))
	]));

	// Hot loop over legs, boosters and generators for a given head, core and arms. It is
	// kept synchronous and uses indexed loops because it runs for every combination.
	const tankBoosters = [glob.noneBooster];
	const searchFrame = (head, core, arms) => {
		const frame = {
			head: head,
			core: core,
			arms: arms,
			weight: head['Weight'] + core['Weight'] + arms['Weight'],
			enLoad: head['ENLoad'] + core['ENLoad'] + arms['ENLoad'],
			ap: head['AP'] + core['AP'] + arms['AP'],
			defenseSum: ['AntiKineticDefense', 'AntiEnergyDefense', 'AntiExplosiveDefense']
				.reduce((acc, key) => acc + head[key] + core[key] + arms[key], 0),
			stability: head['AttitudeStability'] + core['AttitudeStability'],
			targetTracking: getTargetTracking(arms['FirearmSpecialization'],
				eq.armsLoad / arms['ArmsLoadLimit'])
		};
		if(frame.weight + eq.weight + lightestRest > maxWeight)
			return;
		const gens = generatorsByCore.get(core);

		for(let l = 0; l < c.legs.length; l++) {
			const legs = c.legs[l];
			const boosters = legs['LegType'] === 'Tank' ? tankBoosters : c.booster;
			for(let b = 0; b < boosters.length; b++) {
				const booster = boosters[b];
				for(let g = 0; g < gens.length; g++) {
					computeStats(stats, frame, legs, booster, gens[g], eq);
					if(satisfies(stats, cons))
						visit(stats, frame, legs, booster, gens[g].part);
				}
			}
		}
	};

	// Frames (head, core, arms) are searched in chunks of ~100ms, yielding to the event loop
	// between chunks so that the UI can update and the search can be cancelled
	const nCore = c.core.length;
	const nArms = c.arms.length;
	const totalFrames = c.head.length * nCore * nArms;
	let frameIndex = 0;
	while(frameIndex < totalFrames) {
		const chunkEnd = Date.now() + 100;
		while(frameIndex < totalFrames && Date.now() < chunkEnd) {
			const h = Math.floor(frameIndex / (nCore * nArms));
			const co = Math.floor(frameIndex / nArms) % nCore;
			const a = frameIndex % nArms;
			searchFrame(c.head[h], c.core[co], c.arms[a]);
			frameIndex++;
		}
		onProgress(frameIndex / totalFrames);
		await new Promise(resolve => setTimeout(resolve, 0));
		if(isCancelled())
			return false;
	}
	return true;
}

// Runs the search. Returns null if cancelled.
export async function runOptimization(inputs, onProgress = () => {},
	isCancelled = () => false) {

	const weighted = scoreStats
		.filter(stat => inputs.weights[stat] > 0)
		.map(stat => ({
			pos: statPos[stat],
			weight: inputs.weights[stat],
			sign: statSpecs[stat].better === 'high' ? 1 : -1
		}));
	const weightSum = weighted.reduce((acc, w) => acc + w.weight, 0);

	const toRow = (stats, s, frame, legs, booster, generator) => ({
		score: s,
		parts: {head: frame.head, core: frame.core, arms: frame.arms, legs, booster, generator},
		stats: Object.fromEntries(statKeys.map((key, pos) => [key, stats[pos]]))
	});

	// First pass: count valid combinations and find the range of each scored stat. If
	// nothing is scored, this pass also collects the (unordered) results.
	const lo = weighted.map(() => Infinity);
	const hi = weighted.map(() => -Infinity);
	let validCount = 0;
	let best = [];
	const completed1 = await forEachValidCombination(
		inputs,
		p => onProgress(weighted.length ? p / 2 : p),
		isCancelled,
		(stats, frame, legs, booster, generator) => {
			validCount++;
			for(let i = 0; i < weighted.length; i++) {
				const v = stats[weighted[i].pos];
				if(v < lo[i]) lo[i] = v;
				if(v > hi[i]) hi[i] = v;
			}
			if(weighted.length === 0 && best.length < maxResults)
				best.push(toRow(stats, 0, frame, legs, booster, generator));
		}
	);
	if(!completed1)
		return null;
	if(weighted.length === 0 || validCount === 0) {
		onProgress(1);
		return {rows: best, totalCount: validCount};
	}

	// Score is the weighted average of the min-max normalized stats (flipped for stats
	// where lower is better), between 0 and 100
	const score = stats => {
		if(weightSum === 0)
			return 0;
		let acc = 0;
		for(let i = 0; i < weighted.length; i++) {
			const w = weighted[i];
			let norm = hi[i] > lo[i] ? (stats[w.pos] - lo[i]) / (hi[i] - lo[i]) : 1;
			if(w.sign < 0)
				norm = 1 - norm;
			acc += w.weight * norm;
		}
		return 100 * acc / weightSum;
	};

	// Second pass: keep the best maxResults combinations. Candidates are buffered and the
	// buffer is pruned whenever it grows too much, so memory stays bounded.
	let threshold = -Infinity;
	const prune = () => {
		best.sort((a, b) => b.score - a.score);
		best.length = Math.min(best.length, maxResults);
		if(best.length === maxResults)
			threshold = best[maxResults - 1].score;
	};
	const completed2 = await forEachValidCombination(
		inputs,
		p => onProgress(0.5 + p / 2),
		isCancelled,
		(stats, frame, legs, booster, generator) => {
			const s = score(stats);
			if(s <= threshold)
				return;
			best.push(toRow(stats, s, frame, legs, booster, generator));
			if(best.length >= 10 * maxResults)
				prune();
		}
	);
	if(!completed2)
		return null;
	prune();

	onProgress(1);

	return {rows: best, totalCount: validCount};
}
