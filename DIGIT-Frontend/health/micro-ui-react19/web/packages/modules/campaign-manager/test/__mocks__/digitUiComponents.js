const React = require("react");

// Plain-DOM stand-ins for the DIGIT components the calendar popups use.
const PopUp = ({ heading, children, footerChildren, onClose, type }) =>
  React.createElement(
    "div",
    { role: "dialog", "data-type": type },
    React.createElement("h2", null, heading),
    React.createElement("button", { type: "button", onClick: onClose, "aria-label": "close" }, "x"),
    children,
    footerChildren
  );

const Button = ({ label, onClick, isDisabled, id }) =>
  React.createElement("button", { type: "button", id, onClick, disabled: !!isDisabled }, label);

const CardText = ({ children }) => React.createElement("p", null, children);

module.exports = { PopUp, Button, CardText };
