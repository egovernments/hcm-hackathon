import { findIntegratedCampaignErrors, getProductVariantIds, isIntegratedCampaign, resolveBoundaryTasks, withIntegratedTasks } from '../utils/integratedCampaignUtils';
import { BoundaryCode } from '../config/models/brandedTypes';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2027, 0, 4);
const at = (day: number) => START + day * DAY;
const code = (value: string) => value as BoundaryCode;

const rule = (ruleCode: string, pvar: string, cycles = 1) => ({
    id: `id-${ruleCode}`, code: ruleCode, group: ruleCode, beneficiaryType: 'INDIVIDUAL',
    resources: [{ productVariantId: pvar }],
    cycles: Array.from({ length: cycles }, (_, i) => ({ id: i + 1, startDate: at(i), endDate: at(i + 1), deliveries: [{ doseCriteria: [{ condition: '3<=ageandage<=59', ProductVariants: [{ productVariantId: pvar, name: pvar, quantity: 1 }] }] }] })),
});

const campaign = (): any => ({
    startDate: at(0), endDate: at(30),
    deliveryRules: [rule('SMC', 'P-SMC', 3), rule('POLIO', 'P-OPV'), rule('VITA', 'P-VITA')],
    additionalDetails: {
        integratedCampaign: {
            tasks: [
                { code: 'MALARIA', name: 'Malaria', projectType: 'SMC' },
                { code: 'POLIO', name: 'Polio', projectType: 'POLIO', startDate: at(5), endDate: at(10) },
                { code: 'VITAMIN_A', name: 'Vitamin A', projectType: 'VITA' },
            ],
            boundaryTasks: [
                { boundaryCode: 'A', tasks: [{ code: 'POLIO' }, { code: 'MALARIA' }] },
                { boundaryCode: 'B', tasks: [{ code: 'POLIO', startDate: at(8), endDate: at(20) }] },
                { boundaryCode: 'A2', tasks: [{ code: 'VITAMIN_A' }] },
            ],
        },
    },
});
const boundaries = [
    { code: 'ROOT' }, { code: 'A', parent: 'ROOT' }, { code: 'B', parent: 'ROOT' },
    { code: 'A1', parent: 'A' }, { code: 'A2', parent: 'A' },
];
const codes = (map: Map<BoundaryCode, any[]>, boundary: string) => map.get(code(boundary))!.map(task => task.code);

describe('resolveBoundaryTasks', () => {
    it('gives a boundary only its own subset, in campaign order', () => {
        const tasks = resolveBoundaryTasks(campaign(), boundaries);
        expect(codes(tasks, 'A')).toEqual(['MALARIA', 'POLIO']);
        expect(codes(tasks, 'B')).toEqual(['POLIO']);
    });

    it('inherits from the nearest configured parent, and a closer entry wins', () => {
        const tasks = resolveBoundaryTasks(campaign(), boundaries);
        expect(codes(tasks, 'A1')).toEqual(['MALARIA', 'POLIO']);
        expect(codes(tasks, 'A2')).toEqual(['VITAMIN_A']);
    });

    it('gives a level above the configured ones the union, over the widest dates', () => {
        const root = resolveBoundaryTasks(campaign(), boundaries).get(code('ROOT'))!;
        expect(root.map(task => task.code)).toEqual(['MALARIA', 'POLIO', 'VITAMIN_A']);
        expect(root[1]).toMatchObject({ startDate: at(5), endDate: at(20) });
    });

    it('takes dates from the boundary, then the task, then the campaign', () => {
        const tasks = resolveBoundaryTasks(campaign(), boundaries);
        expect(tasks.get(code('B'))![0]).toMatchObject({ startDate: at(8), endDate: at(20) });
        expect(tasks.get(code('A'))![1]).toMatchObject({ startDate: at(5), endDate: at(10) });
        expect(tasks.get(code('A'))![0]).toMatchObject({ startDate: at(0), endDate: at(30) });
    });

    it('moves the cycle of a single-round rule with the task and leaves multi-round cycles alone', () => {
        const [malaria, polio] = resolveBoundaryTasks(campaign(), boundaries).get(code('A'))!;
        expect(polio.projectType.cycles).toEqual([expect.objectContaining({ startDate: at(5), endDate: at(10) })]);
        expect(malaria.projectType.cycles).toHaveLength(3);
        expect(malaria.projectType.cycles![0].startDate).toBe(at(0));
    });

    it('refuses a boundary that is its own parent, instead of never ending', () => {
        const loop = [{ code: 'A', parent: 'B' }, { code: 'B', parent: 'A2' }, { code: 'A2', parent: 'A' }];
        expect(() => resolveBoundaryTasks(campaign(), loop)).toThrow(/is its own parent/);
    });

    it('refuses a lowest-level boundary with no task and a boundary outside the campaign', () => {
        expect(() => resolveBoundaryTasks(campaign(), [...boundaries, { code: 'C', parent: 'ROOT' }])).toThrow(/no task configured for boundaries: C/);
        expect(() => resolveBoundaryTasks(campaign(), boundaries.filter(b => b.code !== 'B'))).toThrow(/outside the campaign: B/);
    });
});

describe('findIntegratedCampaignErrors', () => {
    const errorsAfter = (change: (c: any, config: any) => void) => {
        const input = campaign();
        change(input, input.additionalDetails.integratedCampaign);
        return findIntegratedCampaignErrors(input).join('; ');
    };

    it('accepts a valid configuration', () => expect(errorsAfter(() => undefined)).toBe(''));
    it('rejects a boundary task outside the superset', () =>
        expect(errorsAfter((_, c) => c.boundaryTasks[0].tasks.push({ code: 'MEASLES' }))).toMatch(/MEASLES is not one of the campaign's tasks/));
    it('rejects a task without a delivery rule', () =>
        expect(errorsAfter(c => c.deliveryRules.pop())).toMatch(/no deliveryRules entry with code VITA/));
    it('rejects dates outside the campaign', () =>
        expect(errorsAfter((_, c) => { c.boundaryTasks[1].tasks[0].endDate = at(31); })).toMatch(/boundary B, task POLIO: dates are outside/));
    it('accepts tasks for people and for households in one campaign', () =>
        expect(errorsAfter(c => { c.deliveryRules[1].beneficiaryType = 'HOUSEHOLD'; })).toBe(''));
    it('rejects an unknown beneficiary type', () =>
        expect(errorsAfter(c => { c.deliveryRules[1].beneficiaryType = 'PRODUCT'; })).toMatch(/task POLIO: beneficiaryType must be/));
    it('rejects a rule that gives nothing', () =>
        expect(errorsAfter(c => { c.deliveryRules[1].cycles = []; })).toMatch(/task POLIO: no round falls within its dates/));
    it('rejects a condition the field app cannot read', () =>
        expect(errorsAfter(c => { c.deliveryRules[1].cycles[0].deliveries[0].doseCriteria[0].condition = 'ROUND(age)'; })).toMatch(/cannot use the condition "ROUND\(age\)"/));
    it('rejects boundary dates that leave out every round', () =>
        expect(errorsAfter((_, c) => { c.boundaryTasks[0].tasks[1] = { code: 'MALARIA', startDate: at(20), endDate: at(25) }; })).toMatch(/boundary A, task MALARIA: no round/));
    it('rejects duplicates and a malformed block', () => {
        expect(errorsAfter((_, c) => c.boundaryTasks.push(c.boundaryTasks[0]))).toMatch(/boundary A is configured twice/);
        expect(errorsAfter((_, c) => { c.tasks = []; })).toMatch(/not valid/);
    });
});

describe('project payload', () => {
    it('stamps the tasks and keeps projectType readable for existing apps', () => {
        const tasks = resolveBoundaryTasks(campaign(), boundaries).get(code('B'))!;
        const project = withIntegratedTasks({ name: 'x', additionalDetails: { hierarchyType: 'ADMIN' } }, tasks) as any;
        expect(project.projectTypeId).toBe('id-POLIO');
        expect(project.additionalDetails).toMatchObject({ hierarchyType: 'ADMIN', projectType: { code: 'POLIO' }, interventions: [{ code: 'POLIO', startDate: at(8) }], integratedTasks: [{ code: 'POLIO' }] });
        expect(getProductVariantIds(tasks)).toEqual(['P-OPV']);
    });

    it('describes the project by a per-person task when it also has a household one', () => {
        const input = campaign();
        input.deliveryRules[0].beneficiaryType = 'HOUSEHOLD';
        const project = withIntegratedTasks({}, resolveBoundaryTasks(input, boundaries).get(code('A'))) as any;
        expect(project.projectTypeId).toBe('id-POLIO');
        expect(project.additionalDetails.interventions.map((i: any) => i.beneficiaryType)).toEqual(['HOUSEHOLD', 'HOUSEHOLD', 'HOUSEHOLD', 'INDIVIDUAL']);
    });

    it('leaves ordinary campaigns untouched', () => {
        const project = { additionalDetails: { projectType: { code: 'SMC' } } };
        expect(isIntegratedCampaign({ additionalDetails: {} })).toBe(false);
        expect(withIntegratedTasks(project, undefined)).toBe(project);
    });
});
