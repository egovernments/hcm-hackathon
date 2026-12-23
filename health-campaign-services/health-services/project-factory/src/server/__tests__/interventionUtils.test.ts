import { hasDoseCriteria, toAppCondition, toInterventions } from '../utils/interventionUtils';

const product = { productVariantId: 'P1', name: 'Item', quantity: 1 };
const cycle = (condition: string, extra = {}) => ({ id: 1, deliveries: [{ doseCriteria: [{ condition, ProductVariants: [product] }] }], ...extra });
const task = (rule: any, extra = {}): any => ({ code: 'T', name: 'Task', startDate: 100, endDate: 200, projectType: { beneficiaryType: 'INDIVIDUAL', ...rule }, ...extra });
const household = (condition: string, taskProcedure?: string[]) =>
    toInterventions(task({ beneficiaryType: 'HOUSEHOLD', taskProcedure, cycles: [cycle(condition)] }))[0].doseCriteria;

describe('toAppCondition', () => {
    it.each([
        ['3<=ageandage<=11', '3<=age and age<=11'],
        ['0<=age<59', '0<=age<59'],
        ['12<=ageandage<=59and50<=heightandheight<=53', '12<=age and age<=59 and 50<=height and height<=53'],
        ['gender==FEMALEandage>=180', "gender=='FEMALE' and age>=180"],
        ['3<=ageandage<=11andgender=MALE', "3<=age and age<=11 and gender='MALE'"],
        ['age<3orage>60', 'age<3 or age>60'],
        ['3<=color<5', '3<=color<5'],
        ['1<=membercountandmembercount<=4', '1<=memberCount and memberCount<=4'],
        ['pregnant==true', 'pregnant==true'],
        ['age >= 3 and age < 60', 'age>=3 and age<60'],
        ['age>=3 && age<60', 'age>=3 && age<60'],
        ['gender==MALE and age>=3', "gender=='MALE' and age>=3"],
        ["gender == 'MALE' and age>=3", "gender=='MALE' and age>=3"],
        ['ageinmonths>=3 and ageinmonths<=59', 'ageInMonths>=3 and ageInMonths<=59'],
        ['(age<3 or age>60)and gender=FEMALE', "(age<3 or age>60) and gender='FEMALE'"],
        ['3<=ageandage<=11 or isHead==true', '3<=age and age<=11 or isHead==1'],
        ['structure==CANDLEandage>3', "structure=='CANDLE' and age>3"],
        ['', ''],
    ])('%s', (condition, expected) => expect(toAppCondition(condition)).toBe(expected));

    it.each(['ROUND(age)<3', 'everyone', 'age+1<3', 'age<', '(age>3', 'age>3)', 'foo and bar', 'age>3 and', '(age>3) (age<5)', '()'])('refuses %s', condition => expect(() => toAppCondition(condition)).toThrow());
});

describe('toInterventions', () => {
    it('writes a maximum as a criterion of its own, in both notations', () => {
        const expected = [
            { condition: 'memberCount>4', ProductVariants: [{ ...product, quantity: 3 }] },
            { condition: 'memberCount>=1', perMembers: 2, ProductVariants: [product] },
        ];
        expect(household('MIN(CEIL(memberCount/2), 3)')).toEqual(expected);
        expect(household('memberCount>=1andmaxCount<=3', ['1 bednet is to be distributed per 2 household members.'])).toEqual(expected);
        expect(household('CEIL(memberCount/4)')).toEqual([{ condition: 'memberCount>=1', perMembers: 4, ProductVariants: [product] }]);
    });

    it('refuses a household share it would have to guess', () => {
        expect(() => household('memberCount>=1andmaxCount<=3')).toThrow(/how many members share/);
        expect(() => household('MIN(CEIL(memberCount/0),3)')).toThrow(/at least 1/);
    });

    it('makes one intervention per round and leaves out rounds outside the dates', () => {
        const cycles = [cycle('age<9', { id: 1, startDate: 10, endDate: 90 }), cycle('age<9', { id: 2, startDate: 90, endDate: 150 }), cycle('age<9', { id: 3, startDate: 151, endDate: 300 })];
        expect(toInterventions(task({ cycles }, { campaignNumber: 'CMP-1' }))).toEqual([
            expect.objectContaining({ code: 'T-C2', name: 'Task 2/3', startDate: 100, endDate: 150, campaignNumber: 'CMP-1' }),
            expect.objectContaining({ code: 'T-C3', name: 'Task 3/3', startDate: 151, endDate: 200 }),
        ]);
    });

    it('refuses several rounds without their own dates, which would all open at once', () => {
        const dated = cycle('age<9', { id: 1, startDate: 100, endDate: 120 });
        expect(() => toInterventions(task({ cycles: [dated, cycle('age<9', { id: 2 })] }))).toThrow(/2 rounds, so each needs a startDate/);
        expect(toInterventions(task({ cycles: [cycle('age<9')] }))).toMatchObject([{ code: 'T', startDate: 100, endDate: 200 }]);
    });

    it('refuses a round that gives nothing', () => {
        expect(() => toInterventions(task({ cycles: [{ id: 1, deliveries: [] }] }))).toThrow(/does not say what to give/);
        expect(hasDoseCriteria({ cycles: [{ deliveries: [{ doseCriteria: [{ condition: 'age<9', ProductVariants: [] }] }] }] })).toBe(false);
        expect(hasDoseCriteria({ cycles: [cycle('age<9') as any] })).toBe(true);
    });
});
