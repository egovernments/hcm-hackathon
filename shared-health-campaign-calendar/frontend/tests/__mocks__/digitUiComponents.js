// Plain-DOM stand-ins for the DIGIT UI components the calendar uses.
const React = require("react");

const h = React.createElement;
const Box = (tag) => ({ children, className }) => h(tag, { className }, children);

const Button = ({ label, onClick, isDisabled }) => h("button", { type: "button", onClick, disabled: !!isDisabled }, label);

const PopUp = ({ heading, children, footerChildren, onClose, type }) =>
  h(
    "div",
    { role: "dialog", "aria-label": heading, "data-type": type },
    h("h2", null, heading),
    h("button", { type: "button", "aria-label": "close", onClick: onClose }, "x"),
    children,
    footerChildren
  );

const Toast = ({ label, type, onClose }) =>
  h("div", { role: "status", "data-type": type }, label, h("button", { type: "button", onClick: onClose }, "dismiss"));

const Tag = ({ label }) => h("span", null, label);
const Loader = () => h("div", { role: "progressbar" });
const Timeline = ({ label }) => h("div", null, label);

module.exports = {
  Button,
  Card: Box("div"),
  CardHeader: Box("h3"),
  CardText: Box("p"),
  HeaderComponent: Box("h1"),
  Loader,
  PopUp,
  Tag,
  Timeline,
  Toast,
};
