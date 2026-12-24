const range = (letter, last) => Array.from({ length: last }, (_, i) => `${letter}${i + 1}`);
export const TEST_IDS = {
    camera: range('C', 7),
    voice: range('V', 8),
    server: range('S', 6),
};
const remember = (key, value) => {
    try {
        localStorage.setItem(key, value);
    }
    catch {
        // Private browsing: the field still works, it is just not remembered.
    }
};
const recall = (key) => {
    try {
        return localStorage.getItem(key) ?? '';
    }
    catch {
        return '';
    }
};
/**
 * Tester name, phone model and test number. Name and phone are shared by all pages.
 * A page that is told its test number passes it in and gets no number field.
 */
export function createFields(container, page) {
    const document = container.ownerDocument;
    const add = (text, key, control) => {
        const label = document.createElement('label');
        label.style.cssText = 'display:block;margin-bottom:0.75rem';
        control.style.cssText =
            'display:block;box-sizing:border-box;width:100%;min-height:3rem;font:inherit;font-size:1.1rem';
        control.value = recall(key);
        control.oninput = () => remember(key, control.value);
        label.append(text, control);
        container.append(label);
        return control;
    };
    const tester = add('Tester name', 'dastak.tester', document.createElement('input'));
    const phone = add('Phone model', 'dastak.phone', document.createElement('input'));
    if (typeof page !== 'string') {
        let { testId } = page;
        return {
            read: () => ({ tester: tester.value, phone: phone.value, testId }),
            setTestId: (next) => void (testId = next),
        };
    }
    const select = document.createElement('select');
    for (const id of TEST_IDS[page]) {
        const option = document.createElement('option');
        option.value = option.textContent = id;
        select.append(option);
    }
    const testKey = `dastak.testId.${page}`;
    add('Test number', testKey, select);
    if (!select.value)
        select.value = TEST_IDS[page][0];
    return {
        read: () => ({ tester: tester.value, phone: phone.value, testId: select.value }),
        setTestId(testId) {
            select.value = testId;
            remember(testKey, testId);
        },
    };
}
