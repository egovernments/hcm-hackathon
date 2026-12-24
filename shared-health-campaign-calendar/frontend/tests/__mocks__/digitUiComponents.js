// Plain-DOM stand-ins for the DIGIT UI components the calendar uses.
// Each one keeps what the real component gives a screen reader (role, accessible name) and calls its
// callbacks with the same arguments, so tests exercise the calendar's own logic without the DIGIT runtime.
// The real components live in @egovernments/digit-ui-components (src/atoms, src/molecules).
const React = require("react");

const h = React.createElement;
const { useState } = React;
const Box =
  (tag) =>
  ({ children, className, style, ...rest }) =>
    h(tag, { className, style, ...aria(rest) }, children);
// Only aria-*, role, id and data-* attributes reach the DOM, as with the real components.
const aria = (props) =>
  Object.fromEntries(
    Object.entries(props).filter(([k]) => /^(aria-|data-|role$|id$)/.test(k)),
  );
const onKeys = (fn) => (e) => {
  if (fn && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    fn(e);
  }
};

// Named by ariaLabel, else label, else title (as the real Button). type="actionButton" opens a menu of options.
const Button = ({
  ref,
  label,
  onClick,
  isDisabled,
  ariaLabel,
  title,
  icon,
  submit,
  variation,
  className,
  type,
  options,
  optionsKey = "name",
  onOptionSelect,
  formId,
}) => {
  const [open, setOpen] = useState(false);
  const button = h(
    "button",
    {
      ref,
      type: submit ? "submit" : "button",
      form: formId,
      onClick: type === "actionButton" ? () => setOpen(!open) : onClick,
      disabled: !!isDisabled,
      title: title || "",
      "aria-label": ariaLabel || label || title || undefined,
      "aria-haspopup": type === "actionButton" ? "menu" : undefined,
      "aria-expanded": type === "actionButton" ? open : undefined,
      className,
      "data-variation": variation,
      "data-icon": icon,
    },
    label,
  );
  if (type !== "actionButton") return button;
  return h(
    "div",
    null,
    button,
    open &&
      h(
        "div",
        { role: "listbox", "aria-label": ariaLabel || label },
        (options || []).map((o, i) =>
          h(
            "button",
            {
              key: i,
              type: "button",
              role: "option",
              onClick: () => {
                setOpen(false);
                onOptionSelect?.(o);
              },
            },
            o[optionsKey],
          ),
        ),
      ),
  );
};

const Card = ({
  children,
  className,
  onClick,
  style,
  type,
  variant,
  ReactRef,
  ...rest
}) =>
  h(
    "div",
    {
      className,
      style,
      onClick,
      ref: ReactRef,
      role: onClick ? "button" : undefined,
      tabIndex: onClick ? 0 : undefined,
      onKeyDown: onClick ? onKeys(onClick) : undefined,
      "data-type": type,
      "data-variant": variant,
      ...aria(rest),
    },
    children,
  );

const Tag = ({ label, type, onClick, className, icon }) =>
  h(
    "span",
    {
      className,
      "data-type": type,
      "data-icon": icon,
      onClick,
      role: onClick ? "button" : undefined,
      tabIndex: onClick ? 0 : undefined,
      onKeyDown: onClick ? onKeys(onClick) : undefined,
    },
    label,
  );

const Chip = ({ text, onClick, onTagClick, hideClose, disabled }) =>
  h(
    "span",
    { role: "group", "aria-label": `${text} chip` },
    onTagClick
      ? h("button", { type: "button", onClick: onTagClick }, text)
      : h("span", null, text),
    !hideClose &&
      h(
        "button",
        {
          type: "button",
          "aria-label": `Remove ${text}`,
          onClick: disabled ? undefined : onClick,
        },
        "x",
      ),
  );

const CheckBox = ({
  label,
  checked,
  onChange,
  disabled,
  value,
  id,
  hideLabel,
}) => {
  // With hideLabel the box is named by label and sits in a plain container, as in the real CheckBox.
  const input = h("input", {
    type: "checkbox",
    checked: !!checked,
    onChange,
    disabled: !!disabled,
    value,
    id,
    "aria-label": hideLabel ? label : undefined,
  });
  return hideLabel ? h("span", null, input) : h("label", null, input, label);
};

// A plain <select>: picking an option calls select(option) with the option object, like DIGIT's Dropdown.
const Dropdown = ({
  option = [],
  optionKey = "name",
  selected,
  select,
  placeholder,
  ariaLabel,
  disabled,
}) => {
  const index = selected ? option.indexOf(selected) : -1;
  return h(
    "select",
    {
      "aria-label": ariaLabel || placeholder,
      value: index >= 0 ? String(index) : "",
      disabled: !!disabled,
      onChange: (e) =>
        e.target.value !== "" && select?.(option[Number(e.target.value)]),
    },
    h("option", { value: "" }, placeholder || ""),
    option.map((o, i) =>
      h("option", { key: i, value: String(i) }, o[optionKey]),
    ),
  );
};

// A group of checkboxes; onSelect gets [[null, option], …] for the new selection, like DIGIT's MultiSelectDropdown.
const MultiSelectDropdown = ({
  options = [],
  optionsKey = "name",
  selected = [],
  onSelect,
  label,
  ariaLabel,
  defaultLabel,
  disabled,
}) => {
  const isOn = (o) => selected.some((s) => s.code === o.code);
  return h(
    "fieldset",
    { "aria-label": ariaLabel || label || defaultLabel, disabled: !!disabled },
    options.map((o) =>
      h(
        "label",
        { key: o.code },
        h("input", {
          type: "checkbox",
          checked: isOn(o),
          onChange: () =>
            onSelect?.(
              (isOn(o)
                ? selected.filter((s) => s.code !== o.code)
                : [...selected, o]
              ).map((x) => [null, x]),
            ),
        }),
        o[optionsKey],
      ),
    ),
  );
};

// With showLabel and label it draws a visible label tied to the input, like the real TextInput.
const TextInput = ({
  name,
  id,
  value,
  onChange,
  placeholder,
  type = "text",
  disabled,
  error,
  inputRef,
  onBlur,
  onKeyDown,
  autoComplete,
  showLabel,
  label,
  ariaLabel,
  ...rest
}) => {
  const input = h("input", {
    name,
    id: id || name,
    min: rest.min,
    max: rest.max,
    value: value ?? "",
    onChange,
    placeholder,
    type,
    disabled: !!disabled,
    ref: inputRef,
    onBlur,
    onKeyDown,
    autoComplete,
    "aria-invalid": error ? true : undefined,
    // Named by its visible label when shown, else by ariaLabel, label or placeholder (as the real TextInput).
    "aria-label":
      showLabel && label ? ariaLabel : label || ariaLabel || placeholder,
    ...aria(rest),
  });
  return showLabel && label
    ? h("div", null, h("label", { htmlFor: id || name }, label), input)
    : input;
};

const TextArea = ({
  name,
  id,
  value,
  onChange,
  placeholder,
  disabled,
  ...rest
}) =>
  h("textarea", {
    name,
    id: id || name,
    value: value ?? "",
    onChange,
    placeholder,
    disabled: !!disabled,
    ...aria(rest),
  });

// Radio buttons, one per option; onSelect gets the option's code.
const Toggle = ({
  options = [],
  optionsKey = "name",
  selectedOption,
  onSelect,
  name,
}) =>
  h(
    "div",
    { role: "radiogroup" },
    options.map((o) =>
      h(
        "label",
        { key: o.code },
        h("input", {
          type: "radio",
          name,
          checked: selectedOption === o.code,
          onChange: () => onSelect?.(o.code),
        }),
        o[optionsKey],
      ),
    ),
  );

// Radio buttons; onSelect gets the whole option, like DIGIT's RadioButtons.
const RadioButtons = ({
  options = [],
  optionsKey = "name",
  selectedOption,
  onSelect,
  name,
  disabled,
}) =>
  h(
    "div",
    { role: "radiogroup", "aria-label": name },
    options.map((o, i) =>
      h(
        "label",
        { key: i },
        h("input", {
          type: "radio",
          name,
          disabled: !!disabled,
          checked: selectedOption?.[optionsKey] === o[optionsKey],
          onChange: () => onSelect?.(o),
        }),
        o[optionsKey],
      ),
    ),
  );

const Switch = ({ label, isCheckedInitially, onToggle, ariaLabel, disable }) =>
  h(
    "div",
    null,
    h("button", {
      type: "button",
      role: "switch",
      "aria-checked": !!isCheckedInitially,
      "aria-label": ariaLabel || label,
      disabled: !!disable,
      onClick: () => onToggle?.(!isCheckedInitially),
    }),
    label && h("span", null, label),
  );

const PopUp = ({
  heading,
  children,
  footerChildren,
  onClose,
  onOverlayClick,
  type,
  className,
  description,
}) =>
  h(
    "div",
    { role: "dialog", "aria-label": heading, "data-type": type, className },
    h("h2", null, heading),
    onClose &&
      h(
        "button",
        { type: "button", "aria-label": "close", onClick: onClose },
        "x",
      ),
    onOverlayClick &&
      h(
        "button",
        { type: "button", "aria-label": "overlay", onClick: onOverlayClick },
        "",
      ),
    description && h("p", null, description),
    children,
    footerChildren,
  );

// Like the real Toast, it calls onClose by itself after transitionTime (5 s unless given).
const Toast = ({ label, type, onClose, transitionTime }) => {
  React.useEffect(() => {
    const timer = setTimeout(() => onClose?.(), transitionTime || 5000);
    return () => clearTimeout(timer);
  }, [onClose, transitionTime]);
  return h(
    "div",
    {
      role: type === "error" || type === "warning" ? "alert" : "status",
      "data-type": type,
    },
    label,
    onClose && h("button", { type: "button", onClick: onClose }, "dismiss"),
  );
};

const AlertCard = ({
  label,
  text,
  variant,
  additionalElements = [],
  className,
}) =>
  h(
    "div",
    { role: "alert", "data-variant": variant, className },
    h("h2", null, label),
    text && h("p", null, text),
    ...additionalElements.map((el, i) => h("div", { key: i }, el)),
  );

const Loader = ({ loaderText }) =>
  // Like the real Loader: a polite status region showing "text...".
  h("div", { role: "status", "aria-live": "polite" }, loaderText ? `${loaderText}...` : null);

const Timeline = ({
  label,
  subElements = [],
  variant,
  additionalElements = [],
  className,
}) =>
  h(
    "div",
    { "data-variant": variant, className },
    h("span", null, label),
    subElements.map((s, i) => h("span", { key: i }, s)),
    additionalElements.map((el, i) => h("div", { key: `a${i}` }, el)),
  );
const TimelineMolecule = ({ children }) => h("ol", null, children);

// Sections of label / value pairs; a pair with type "custom" draws renderCustomContent(value).
const SummaryCard = ({ sections = [], className }) =>
  h(
    "div",
    { className },
    sections.map((s, i) =>
      h(
        "section",
        { key: i },
        s.header && h("h3", null, s.header),
        h(
          "dl",
          null,
          (s.fieldPairs || []).map((f, j) =>
            h(
              "div",
              { key: j },
              h("dt", null, f.label),
              h(
                "dd",
                null,
                f.type === "custom" && f.renderCustomContent
                  ? f.renderCustomContent(f.value)
                  : f.value,
              ),
            ),
          ),
        ),
      ),
    ),
  );

const FilterCard = ({
  title,
  children,
  primaryActionLabel,
  secondaryActionLabel,
  onPrimaryPressed,
  onSecondaryPressed,
  onClose,
  addClose,
  className,
}) =>
  h(
    "div",
    { className, role: "region", "aria-label": title },
    h("h2", null, title),
    addClose &&
      h(
        "button",
        {
          type: "button",
          className: "close-icon",
          "aria-label": "Close filter panel",
          onClick: onClose,
        },
        "x",
      ),
    children,
    secondaryActionLabel &&
      h(
        "button",
        { type: "button", onClick: onSecondaryPressed },
        secondaryActionLabel,
      ),
    primaryActionLabel &&
      h(
        "button",
        { type: "button", onClick: onPrimaryPressed },
        primaryActionLabel,
      ),
  );

// Like the real Tab: the tab list, then the children (the caller's panel) under it.
const Tab = ({
  configNavItems = [],
  configItemKey = "code",
  configDisplayKey = "name",
  activeLink,
  setActiveLink,
  onTabClick,
  children,
}) =>
  h(
    React.Fragment,
    null,
    h(
      "div",
      { role: "tablist" },
      configNavItems.map((item) =>
        h(
          "button",
          {
            key: item[configItemKey],
            type: "button",
            role: "tab",
            "aria-selected": activeLink === item[configItemKey],
            onClick: () => {
              setActiveLink?.(item[configItemKey]);
              onTabClick?.(item);
            },
          },
          item[configDisplayKey],
        ),
      ),
    ),
    children,
  );

const Stepper = ({ customSteps = {}, currentStep = 1, onStepClick }) =>
  h(
    "ol",
    { role: "group" },
    Object.values(customSteps).map((s, i) =>
      h(
        "li",
        {
          key: i,
          role: "button",
          "aria-current": i + 1 === currentStep ? "step" : "false",
          onClick: () => onStepClick?.(i),
        },
        s,
      ),
    ),
  );

const MetricCard = ({ metrics = [], className }) =>
  h(
    "dl",
    { className },
    metrics.map((m, i) =>
      h(
        "div",
        { key: i },
        h("dt", null, m.description),
        h("dd", null, m.value),
      ),
    ),
  );

const Menu = ({ options = [], optionsKey = "name", onSelect, ariaLabel }) =>
  h(
    "div",
    { role: "listbox", "aria-label": ariaLabel },
    options.map((o, i) =>
      h(
        "button",
        {
          key: i,
          type: "button",
          role: "option",
          onClick: () => onSelect?.(o),
        },
        o[optionsKey],
      ),
    ),
  );

// Like the real BackLink: a role="button" div named by its own message key, whatever label it shows.
const BackLink = ({ label, onClick, disabled }) =>
  h(
    "div",
    {
      role: "button",
      tabIndex: disabled ? -1 : 0,
      "aria-label": "CS_COMMON_BACK",
      "aria-disabled": !!disabled,
      onClick: disabled ? undefined : onClick,
      onKeyDown: disabled ? undefined : onKeys(onClick),
    },
    label || "CS_COMMON_BACK",
  );

const FileUpload = ({ id, label, onUpload, accept, multiple, disabled }) =>
  h(
    "label",
    null,
    label,
    h("input", {
      type: "file",
      id,
      accept,
      multiple: !!multiple,
      disabled: !!disabled,
      onChange: (e) => onUpload?.(Array.from(e.target.files || [])),
    }),
  );

const TooltipWrapper = ({ children, title }) =>
  h(
    "span",
    { "data-tooltip": typeof title === "string" ? title : undefined },
    children,
  );

// The action bar at the bottom of a form: the actionFields (Buttons) in order, then any children.
const Footer = ({ actionFields = [], children, className }) =>
  h(
    "div",
    { className },
    actionFields.map((f, i) => h("div", { key: i }, f)),
    children,
  );

// Like the real BreadCrumb: a list of links (internalLink goes through the router), the last crumb plain text.
const BreadCrumb = ({ crumbs = [], className }) => {
  const { Link } = require("react-router-dom");
  const shown = crumbs.filter((c) => c.show !== false);
  return h(
    "nav",
    { "aria-label": "breadcrumb", className },
    h(
      "ol",
      null,
      shown.map((c, i) =>
        h(
          "li",
          { key: i },
          i < shown.length - 1 && (c.internalLink || c.externalLink)
            ? c.internalLink
              ? h(Link, { to: c.internalLink }, c.content)
              : h("a", { href: c.externalLink }, c.content)
            : h("span", { "aria-current": i === shown.length - 1 ? "page" : undefined }, c.content),
        ),
      ),
    ),
  );
};

module.exports = {
  AlertCard,
  BackLink,
  BreadCrumb,
  Button,
  Card,
  CardHeader: Box("h3"),
  CardLabel: Box("label"),
  CardText: Box("p"),
  CheckBox,
  Chip,
  Divider: () => h("hr"),
  Dropdown,
  ErrorMessage: ({ message }) => h("p", { role: "alert" }, message),
  FileUpload,
  FilterCard,
  Footer,
  HeaderBar: ({ start, main, end }) => h("div", { className: "digit-header-wrap" }, start, main, end),
  HeaderComponent: Box("h1"),
  LabelFieldPair: Box("div"),
  Loader,
  Menu,
  MetricCard,
  MultiSelectDropdown,
  PopUp,
  RadioButtons,
  Stepper,
  SummaryCard,
  // The library's icon set: any icon, drawn as an empty svg that names itself.
  SVG: new Proxy({}, { get: (_, name) => (props) => h("svg", { "data-icon": String(name), "aria-hidden": "true", width: props?.width, height: props?.height }) }),
  Switch,
  Tab,
  TableBody: Box("tbody"),
  // Like the real TableCell: a header cell shows its children; a body cell shows cellData (columnType "custom"),
  // falling back to children.
  TableCell: ({ children, isHeader, cellData, className }) =>
    isHeader
      ? h("th", { className, scope: "col" }, children)
      : h("td", { className }, children ?? cellData),
  TableHeader: Box("thead"),
  TableMain: Box("table"),
  TableRow: Box("tr"),
  Tag,
  TextArea,
  TextInput,
  Timeline,
  TimelineMolecule,
  Toast,
  Toggle,
  TooltipWrapper,
};
