import PropTypes from "prop-types";

/** The top bar. `children` sits on the right, for actions that apply to the whole page. */
const AppHeader = ({ children }) => (
  <header className="app-header">
    <h1>Reporting assistant</h1>
    {children}
  </header>
);

AppHeader.propTypes = { children: PropTypes.node };

export default AppHeader;
