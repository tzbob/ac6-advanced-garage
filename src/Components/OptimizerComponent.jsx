import { useContext, useEffect, useMemo, useRef, useState } from 'react';

import * as glob from '../Misc/Globals.js';
import {
	runOptimization, countCombinations, toAssembly, headList, coreList, armsList, legsList,
	boosterList, fcsList, generatorList, unitLists, legTypeList, statSpecs, constraintSpecs,
	scoreStats, maxScoreWeight, maxResults, resultPartColumns, confirmationThreshold,
	statKeys
} from '../Misc/Optimizer.js';
import {copyBuildLink, copyOptimizerLink, parseOptimizerQuery} from 
	'../Misc/BuildImportExport.js';

import {OptimizerStateContext, OptimizerStateDispatchContext} from
	'../Contexts/OptimizerStateContext.jsx';

import DraggableTable from './DraggableTable.jsx';
import ModalWrapper from './ModalWrapper.jsx';
import InfoBox from './InfoBox.jsx';

/***************************************************************************************/

const panelStyle = {
	...glob.dottedBackgroundStyle(),
	boxSizing: 'border-box',
	padding: '15px',
	marginTop: '10px'
};

const dimTextColor = 'rgb(151, 173, 184)';
const warningColor = 'rgb(221, 51, 51)';
const longDash = '‒';

// `headerRight` is displayed on the right of the title row
const Panel = ({title, info, style, headerRight, children}) => (
	<div style={{...panelStyle, ...style}}>
		<div style={{display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px',
			height: '24px'}}>
			<div>{glob.boxCharacter + ' ' + title}</div>
			{
				info ?
					<div style={{width: '16px'}}>
						<InfoBox name={'optimizer-' + title} tooltip={info} place='right'/>
					</div> :
					<></>
			}
			<div style={{flexGrow: 1}} />
			{headerRight}
		</div>
		{children}
	</div>
);

const PartSelect = ({id, label, parts, value, onChange, allowAny}) => (
	<div style={{flex: '1 1 0', minWidth: 0}}>
		<label style={{display: 'block', marginBottom: '4px'}} htmlFor={id}>{label}</label>
		<select
			id={id}
			style={{width: '100%', padding: '2px'}}
			value={value === null ? '' : value}
			onChange={event => onChange(event.target.value === '' ? null :
				Number(event.target.value))}
		>
			{allowAny ? <option value=''>ANY</option> : <></>}
			{
				parts.map(part => <option key={part['ID']} value={part['ID']}>
					{part['Name']}</option>)
			}
		</select>
	</div>
);

// Number field that only accepts non-negative numbers. While typing, invalid values are
// kept locally and only valid ones are propagated
const NumberInput = ({id, value, disabled, onChange}) => {
	const [internal, setInternal] = useState(String(value));
	const [focused, setFocused] = useState(false);

	useEffect(() => {
		if(!focused)
			setInternal(String(value));
	}, [value, focused]);

	const handleChange = event => {
		const val = event.target.value;
		setInternal(val);
		const num = Number(val);
		if(val !== '' && !Number.isNaN(num) && num >= 0)
			onChange(num);
	};

	const handleKeyPress = event => {
		if(!/[0-9.]/.test(event.key))
			event.preventDefault();
	};

	return (
		<input
			id={id}
			style={{width: '65px', padding: '1px 5px', textAlign: 'right',
				backgroundColor: glob.paletteColor(3), opacity: disabled ? 0.4 : 1}}
			value={internal}
			disabled={disabled}
			onChange={handleChange}
			onKeyPress={handleKeyPress}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
		/>
	);
};

const StatInfo = ({stat}) => (
	statSpecs[stat].info ?
		<div style={{width: '14px', flexShrink: 0}}>
			<InfoBox name={'optimizer-stat-' + stat} tooltip={statSpecs[stat].info}
				place='right'/>
		</div> :
		<></>
);

const ConstraintRow = ({spec, constraint, onChange}) => {
	const id = 'optimizer-constraint-' + spec.stat;
	return (
		<div style={{display: 'flex', alignItems: 'center', gap: '8px', height: '30px',
			opacity: constraint.enabled ? 1 : 0.6}}>
			<input
				type='checkbox'
				id={id + '-enabled'}
				checked={constraint.enabled}
				onChange={() => onChange({...constraint, enabled: !constraint.enabled})}
			/>
			<label htmlFor={id + '-enabled'} style={{whiteSpace: 'nowrap'}}>
				{glob.toDisplayString(spec.stat)}
			</label>
			<StatInfo stat={spec.stat} />
			<div style={{flexGrow: 1}} />
			<span style={{width: '15px', textAlign: 'center'}}>
				{spec.bound === 'min' ? '≥' : '≤'}
			</span>
			<NumberInput
				id={id}
				value={constraint.value}
				disabled={!constraint.enabled}
				onChange={value => onChange({...constraint, value: value})}
			/>
		</div>
	);
};

const WeightSlider = ({stat, value, onChange}) => {
	const id = 'optimizer-weight-' + stat;
	const lowerIsBetter = statSpecs[stat].better === 'low';
	return (
		<div style={{opacity: value > 0 ? 1 : 0.6}}>
			<div style={{display: 'flex', justifyContent: 'space-between'}}>
				<label htmlFor={id}>
					{glob.toDisplayString(stat) + (lowerIsBetter ? ' (LOWER)' : '')}
				</label>
				<span>{value}</span>
			</div>
			<input
				type='range'
				id={id}
				style={{width: '100%', margin: '2px 0px 0px 0px'}}
				min='0'
				max={maxScoreWeight}
				step='0.5'
				value={value}
				onChange={event => onChange(Number(event.target.value))}
			/>
		</div>
	);
};

// The progress is owned by this component and updated through `setterRef`, so that
// progress updates during a search only re-render the bar and not the whole section
const ProgressBar = ({setterRef}) => {
	const [progress, setProgress] = useState(0);

	useEffect(() => {
		setterRef.current = setProgress;
		return () => {setterRef.current = () => {}};
	}, [setterRef]);

	return (
		<div style={{display: 'flex', alignItems: 'center', gap: '8px'}}>
			<div style={{width: '200px', height: '16px', 
				border: '1px solid ' + glob.paletteColor(5), background: glob.paletteColor(0)}}>
				<div style={{width: (progress * 100) + '%', height: '100%',
					background: glob.paletteColor(5)}} />
			</div>
			<span style={{minWidth: '45px'}}>{Math.round(progress * 100) + '%'}</span>
		</div>
	);
};

const linkLoaderTooltip = 'Insert an optimizer link generated by the CREATE OPTIMIZER ' +
	'LINK button. This is equivalent to pasting a link in the address bar except it ' +
	'doesn\'t reset the state of the site.';

// Loads and creates optimizer links, like the build link controls of the build section
const LinkControls = ({inputs, loadInputs}) => {
	const [linkString, setLinkString] = useState('');

	const handleLoad = event => {
		event.preventDefault();
		let query;
		try {
			query = new URL(linkString).searchParams.get('optimizer') ?? '';
		} catch {
			query = '';
		}
		loadInputs(parseOptimizerQuery(query));
	};

	return (
		<div style={{display: 'flex', alignItems: 'center', gap: '5px'}}>
			<div style={{width: '16px'}}>
				<InfoBox name={'optimizer-link-loader'} tooltip={linkLoaderTooltip}
					place='bottom-start'/>
			</div>
			<label htmlFor='optimizer-link-input'>OPTIMIZER LINK:</label>
			<form onSubmit={handleLoad} style={{display: 'flex', alignItems: 'center'}}>
				<input
					id='optimizer-link-input'
					style={{width: '130px', height: '24px', backgroundColor: glob.paletteColor(3)}}
					value={linkString}
					onChange={event => setLinkString(event.target.value)}
				/>
				<input type='submit' value='LOAD'
					style={{marginLeft: '10px', padding: '1px 10px'}}/>
			</form>
			<button style={{marginLeft: '20px', padding: '1px 10px'}} 
				onClick={() => copyOptimizerLink(inputs)}>
				CREATE OPTIMIZER LINK
			</button>
		</div>
	);
};

/***************************************************************************************/

const ConfirmModal = ({count, onConfirm, closeModal}) => (
	<div style={{textAlign: 'justify'}}>
		<p style={{paddingBottom: '15px'}}>
			{'This search covers ' + count.toLocaleString('en-US') + ' combinations and ' +
				'can take a long time, especially on slower devices. Consider fixing some ' +
				'parts or excluding some leg types to reduce the number of combinations.'}
		</p>
		<div style={{display: 'flex', justifyContent: 'center', gap: '20px'}}>
			<button onClick={onConfirm}>SEARCH ANYWAY</button>
			<button onClick={closeModal}>BACK (ESC)</button>
		</div>
	</div>
);

function partColumnSlot(col) {
	return col.toLowerCase();
}

function formatStat(row, key) {
	const val = row.stats[key];
	const isTank = row.parts.legs['LegType'] === 'Tank';
	if(isTank && ['MeleeQBCycles', 'JumpDistance'].includes(key))
		return longDash;
	if(val < 0)
		return '-' + glob.toValueAndDisplayNumber(-val)[1];
	return glob.toValueAndDisplayNumber(val)[1];
}

const ResultCell = ({row, colName, equipment}) => {
	if(colName === 'Score')
		return (
			<div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
				<span>{row.score.toFixed(1)}</span>
				<button
					// Small enough not to make the row taller than the other cells
					style={{padding: '0px 4px', fontSize: '13px', lineHeight: '15px',
						borderWidth: '1px'}}
					onClick={() => copyBuildLink(toAssembly(row, equipment))}
					title='Copy build link to clipboard'
				>
					LINK
				</button>
			</div>
		);
	if(resultPartColumns.includes(colName))
		return row.parts[partColumnSlot(colName)]['Name'];
	const isNegative = row.stats[colName] < 0;
	return (
		<span style={{color: isNegative ? warningColor : 'inherit'}}>
			{formatStat(row, colName)}
		</span>
	);
};

function resultSortValue(row, key) {
	if(key === 'Score')
		return row.score;
	if(resultPartColumns.includes(key))
		return row.parts[partColumnSlot(key)]['Name'];
	return row.stats[key];
}

function resultSortingFunction(key, ascend, a, b) {
	const x = resultSortValue(a, key);
	const y = resultSortValue(b, key);
	let res = typeof x === 'string' ? x.localeCompare(y) : x - y;
	if(!ascend)
		res = -res;
	// Ties are broken by score
	return res === 0 ? b.score - a.score : res;
}

function resultHeaderLabel(key) {
	return key === 'Score' ? 'Score' : glob.toDisplayString(key);
}

// Column widths fitted to the content: the widest value and the longest word of the header
// (header labels wrap and leave 40px for the sorting and drag indicators)
const cellPadding = 24;
const headerPadding = 44;
function computeColumnWidths(rows) {
	const context = document.createElement('canvas').getContext('2d');
	context.font = '16px Square721-BT, sans-serif';
	const textWidth = text => context.measureText(String(text)).width;

	const widths = {};
	for(const col of [...resultPartColumns, ...statKeys]) {
		const values = rows.map(row => resultPartColumns.includes(col) ?
			row.parts[partColumnSlot(col)]['Name'] : formatStat(row, col));
		const headerWords = resultHeaderLabel(col).split(' ');
		widths[col] = Math.ceil(Math.max(
			...values.map(textWidth).map(w => w + cellPadding),
			...headerWords.map(textWidth).map(w => w + headerPadding),
			70
		));
	}
	// Score: number + LINK button
	widths['Score'] = Math.ceil(textWidth('100.0') + cellPadding + 50);
	return widths;
}

// Stats that were constrained or scored in the search that produced the results
function relevantStats(inputs) {
	return statKeys.filter(
		stat => inputs.constraints[stat]?.enabled || inputs.weights[stat] > 0
	);
}

// Applies a reordering of the visible columns to the full column order: the moved column
// is placed right before the visible column that now follows it (or after the one that
// now precedes it if it was moved to the end), so hidden columns keep their place
function mergeColumnOrder(fullOrder, oldVisible, newVisible) {
	const sameWithout = col => {
		const a = oldVisible.filter(c => c !== col);
		const b = newVisible.filter(c => c !== col);
		return a.every((c, pos) => c === b[pos]);
	};
	const moved = newVisible.find(sameWithout);
	if(moved === undefined)
		return fullOrder;
	const newOrder = fullOrder.filter(col => col !== moved);
	const pos = newVisible.indexOf(moved);
	const insertPos = pos < newVisible.length - 1 ?
		newOrder.indexOf(newVisible[pos + 1]) :
		newOrder.indexOf(newVisible[pos - 1]) + 1;
	newOrder.splice(insertPos, 0, moved);
	return newOrder;
}

const ResultsPanel = ({result, equipment}) => {
	const state = useContext(OptimizerStateContext);
	const stateDispatch = useContext(OptimizerStateDispatchContext);

	// The table starts compact, showing only the stats that were constrained or scored and
	// the parts that were searched over (fixed parts are the same in every row)
	const [showAllStats, setShowAllStats] = useState(false);
	const shownColumns = new Set(showAllStats ? [...resultPartColumns, ...statKeys] :
		[...result.searchedParts, ...result.relevantStats]);
	const columnOrder = state.columnOrder.filter(
		col => col === 'Score' || shownColumns.has(col)
	);
	const sorting = columnOrder.includes(state.sorting.key) ? state.sorting :
		{key: 'Score', ascend: false};
	const columnWidths = useMemo(() => computeColumnWidths(result.rows), [result]);

	const changeSorting = key => {
		let ascend;
		if(key === sorting.key)
			ascend = !sorting.ascend;
		else if(key === 'Score')
			ascend = false;
		else if(resultPartColumns.includes(key))
			ascend = true;
		else
			ascend = statSpecs[key].better === 'low';
		stateDispatch({target: 'sorting', value: {key: key, ascend: ascend}});
	};

	return (
		<div style={panelStyle}>
			<div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center',
				marginBottom: '12px'}}>
				<div>{glob.boxCharacter + ' RESULTS: ' + resultsSummary(result)}</div>
				<button style={{width: '250px'}} onClick={() => setShowAllStats(!showAllStats)}>
					{showAllStats ? 'SHOW RELEVANT COLUMNS' : 'SHOW ALL COLUMNS'}
				</button>
			</div>
			<div className='my-scrollbar' style={{maxHeight: '700px', overflow: 'auto',
				width: 'fit-content', maxWidth: '100%', margin: '0px auto'}}>
				<DraggableTable
					data={result.rows}
					columnOrder={columnOrder}
					sorting={sorting}
					changeSorting={changeSorting}
					changeOrdering={newOrder => stateDispatch({target: 'columnOrder',
						value: mergeColumnOrder(state.columnOrder, columnOrder, newOrder)})}
					toCellContent={(row, colName) => <ResultCell row={row} colName={colName}
						equipment={equipment} />}
					toHeaderLabel={resultHeaderLabel}
					sortingFunction={resultSortingFunction}
					getColumnWidth={key => columnWidths[key]}
				/>
			</div>
		</div>
	);
};

function resultsSummary(result) {
	const count = result.totalCount.toLocaleString('en-US');
	if(result.totalCount === 0)
		return 'No combination satisfies the constraints';
	else if(result.totalCount > maxResults)
		return count + ' valid combinations, showing the best ' + maxResults;
	else
		return count + ' valid combinations';
}

/***************************************************************************************/

const scoreInfo =
	'The score is a weighted average of the selected stats, between 0 and 100. Every stat ' +
	'is rescaled so that the worst value among the valid combinations counts as 0 and the ' +
	'best one counts as 1 (for stats marked as LOWER, lower values are better). Stats with ' +
	'zero weight are ignored.';

const constraintsInfo =
	'Only combinations satisfying all the enabled constraints are considered. Values ' +
	'are computed in the same way as the build section.';

const equipmentInfo =
	'Fixed parts that are included in every combination. They contribute to total weight, ' +
	'load and EN load but are otherwise not optimized.';

// Inputs that affect the search, used to detect when results are out of date
function searchInputs(state) {
	const {parts, legTypes, withinLimits, equipment, constraints, weights} = state;
	return JSON.stringify({parts, legTypes, withinLimits, equipment, constraints, weights});
}

const OptimizerComponent = () => {

	const state = useContext(OptimizerStateContext);
	const stateDispatch = useContext(OptimizerStateDispatchContext);

	// Results are kept outside of the optimizer state context because they are not
	// inputs, so they are lost when switching section
	const [result, setResult] = useState(null);
	const [calculating, setCalculating] = useState(false);
	const setProgressRef = useRef(() => {});
	const [confirmModal, setConfirmModal] = useState(false);
	const resultsRef = useRef(null);
	// Incremented to cancel the running search
	const searchId = useRef(0);

	const combinationCount = useMemo(() => countCombinations(state), [state]);

	// Stop the search if the component is unmounted
	useEffect(() => () => {searchId.current++}, []);

	// Bring new results into view
	useEffect(() => {
		if(result !== null)
			resultsRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
	}, [result]);

	const dispatch = (target, key, value) => stateDispatch({target, key, value});

	const runSearch = async () => {
		setConfirmModal(false);
		setCalculating(true);
		const id = ++searchId.current;
		const isCancelled = () => searchId.current !== id;
		const inputs = state;
		const res = await runOptimization(inputs, p => setProgressRef.current(p),
			isCancelled);
		if(res === null || isCancelled())
			return;
		setResult({...res, id: id, inputs: searchInputs(inputs), equipment: inputs.equipment,
			relevantStats: relevantStats(inputs), searchedParts: resultPartColumns.filter(
				col => inputs.parts[partColumnSlot(col)] === null
			)});
		setCalculating(false);
	};

	const handleCalculate = () => {
		if(combinationCount > confirmationThreshold)
			setConfirmModal(true);
		else
			runSearch();
	};

	const handleCancel = () => {
		searchId.current++;
		setCalculating(false);
	};

	const isStale = result !== null && result.inputs !== searchInputs(state);

	const constraintColumns = [
		constraintSpecs.slice(0, Math.ceil(constraintSpecs.length / 2)),
		constraintSpecs.slice(Math.ceil(constraintSpecs.length / 2))
	];

	return (
		<>
		<Panel title='PARTS TO OPTIMIZE'
			info={'Parts set to ANY are searched over, other ones are fixed.'}
			headerRight={<LinkControls inputs={state} 
				loadInputs={inputs => stateDispatch({target: 'allInputs', value: inputs})} />}>
			<div style={{display: 'flex', gap: '15px'}}>
				{
					[['head', 'HEAD', headList], ['core', 'CORE', coreList],
						['arms', 'ARMS', armsList], ['legs', 'LEGS', legsList],
						['booster', 'BOOSTER', boosterList],
						['generator', 'GENERATOR', generatorList]].map(
						([slot, label, list]) => <PartSelect key={slot}
							id={'optimizer-part-' + slot}
							label={label}
							parts={list}
							value={state.parts[slot]}
							allowAny
							onChange={value => dispatch('parts', slot, value)}
						/>
					)
				}
			</div>
		</Panel>
		<Panel title='FIXED EQUIPMENT' info={equipmentInfo}>
			<div style={{display: 'flex', gap: '15px'}}>
				{
					[['rightArm', unitLists.rightArm], ['leftArm', unitLists.leftArm],
						['rightBack', unitLists.rightBack], ['leftBack', unitLists.leftBack],
						['fcs', fcsList]].map(
						([slot, list]) => <PartSelect key={slot}
							id={'optimizer-equipment-' + slot}
							label={glob.toDisplayString(slot)}
							parts={list}
							value={state.equipment[slot]}
							onChange={value => dispatch('equipment', slot, value)}
						/>
					)
				}
			</div>
		</Panel>
		<div style={{display: 'flex', gap: '10px'}}>
			<Panel title='CONSTRAINTS' info={constraintsInfo} style={{flex: '1 1 0'}}>
				<div style={{display: 'flex', alignItems: 'center', gap: '15px',
					height: '30px'}}>
					<span>LEG TYPES:</span>
					{
						legTypeList.map(
							type => <label key={type}>
								<input type='checkbox' checked={state.legTypes[type]}
									onChange={() => dispatch('legTypes', type,
										!state.legTypes[type])} />
								{' ' + type.toUpperCase()}
							</label>
						)
					}
				</div>
				<div style={{height: '30px', display: 'flex', alignItems: 'center',
					marginBottom: '5px'}}>
					<label>
						<input type='checkbox' checked={state.withinLimits}
							onChange={() => stateDispatch({target: 'withinLimits',
								value: !state.withinLimits})} />
						{' WITHIN LOAD, ARMS LOAD AND EN OUTPUT LIMITS'}
					</label>
				</div>
				<div style={{display: 'flex', gap: '40px'}}>
					{
						constraintColumns.map(
							(column, pos) => <div key={pos} style={{flex: '1 1 0', minWidth: 0}}>
								{
									column.map(
										spec => <ConstraintRow key={spec.stat}
											spec={spec}
											constraint={state.constraints[spec.stat]}
											onChange={value => dispatch('constraints', spec.stat,
												value)}
										/>
									)
								}
							</div>
						)
					}
				</div>
			</Panel>
			<Panel title='SCORE WEIGHTS' info={scoreInfo} style={{flex: '1 1 0'}}>
				<div style={{display: 'grid', gridTemplateColumns: '1fr 1fr',
					columnGap: '40px', rowGap: '12px'}}>
					{
						scoreStats.map(
							stat => <WeightSlider key={stat}
								stat={stat}
								value={state.weights[stat]}
								onChange={value => dispatch('weights', stat, value)}
							/>
						)
					}
				</div>
			</Panel>
		</div>
		<div style={{...panelStyle, display: 'flex', alignItems: 'center', gap: '20px',
			height: '60px'}}>
			{
				calculating ?
					<>
						<button style={{width: '130px'}} onClick={handleCancel}>CANCEL</button>
						<ProgressBar setterRef={setProgressRef} />
					</> :
					<button style={{width: '130px'}} onClick={handleCalculate}
						disabled={combinationCount === 0}>
						CALCULATE
					</button>
			}
			<span style={{color: dimTextColor}}>
				{combinationCount.toLocaleString('en-US') + ' combinations to search'}
			</span>
			{
				isStale && !calculating ?
					<span style={{color: warningColor}}>
						Results may be out of date: inputs changed since the last calculation.
					</span> :
					<></>
			}
		</div>
		<ModalWrapper isOpen={confirmModal} closeModal={() => setConfirmModal(false)}>
			{
				confirmModal ?
					<ConfirmModal count={combinationCount} onConfirm={runSearch}
						closeModal={() => setConfirmModal(false)} /> :
					<></>
			}
		</ModalWrapper>
		{/* Padding instead of margin so that the space stays within the page background */}
		<div ref={resultsRef} style={{paddingBottom: '20px'}}>
			{
				// Keyed by search so that every new search starts with the compact view
				result !== null ?
					<ResultsPanel key={result.id} result={result} equipment={result.equipment} /> :
					<></>
			}
		</div>
		</>
	);
};

export default OptimizerComponent;
