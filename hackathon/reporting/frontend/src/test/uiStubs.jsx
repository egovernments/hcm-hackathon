/* Plain HTML stand-ins for the DIGIT components, with the same props the app passes. */
/* eslint-disable react/prop-types */

export const Button = ({ label, onClick, isDisabled, type = "button" }) => (
  <button type={type} onClick={onClick} disabled={isDisabled}>
    {label}
  </button>
);
export const Card = ({ children, className }) => <div className={className}>{children}</div>;
export const CheckBox = ({ label, checked, onChange, disabled }) => (
  <label>
    <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} />
    {label}
  </label>
);
export const TextInput = ({ id, name, value, onChange, placeholder, disabled }) => (
  <input id={id} name={name} aria-label={placeholder} value={value} onChange={onChange} disabled={disabled} />
);
export const Tag = ({ label }) => <span>{label}</span>;
export const AlertCard = ({ label, text }) => (
  <div role="alert">
    {label}: {text}
  </div>
);
export const Loader = () => <div role="status">Loading</div>;
export const Accordion = ({ title, children }) => (
  <details>
    <summary>{title}</summary>
    {children}
  </details>
);
export const BreadCrumb = ({ crumbs }) => <nav>{crumbs.map((crumb) => crumb.content).join(" / ")}</nav>;
export const HeaderComponent = ({ children }) => <h1>{children}</h1>;
export const Header = ({ ulb, actionFields }) => (
  <header>
    {ulb}
    {actionFields}
  </header>
);
export const Tab = ({ configNavItems, configItemKey, activeLink, setActiveLink }) => (
  <div role="tablist">
    {configNavItems.map((item) => (
      <button
        key={item[configItemKey]}
        type="button"
        role="tab"
        aria-selected={activeLink === item[configItemKey]}
        onClick={() => setActiveLink(item[configItemKey])}
      >
        {item.name}
      </button>
    ))}
  </div>
);
