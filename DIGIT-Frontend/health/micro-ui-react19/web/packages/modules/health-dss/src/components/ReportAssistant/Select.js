import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";

let nextId = 0;

/**
 * A drop-down list in DIGIT colours that works with a mouse and with the keyboard. With `tag` it is a small tag with
 * its label inside; `text` is what it shows when that is not the name of an option.
 */
const Select = ({ label, options, value, placeholder, disabled, tag, text, onChange }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [id] = useState(() => `ra-select-${++nextId}`);
  const root = useRef(null);
  const list = useRef(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return undefined;
    // In a scrolling thread the list would otherwise open out of sight.
    list.current.scrollIntoView({ block: "nearest" });
    const closeOutside = (event) => !root.current.contains(event.target) && setOpen(false);
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [open]);

  const show = () => {
    setActive(Math.max(0, options.indexOf(selected)));
    setOpen(true);
  };

  const choose = (option) => {
    onChange(option.value);
    setOpen(false);
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) show();
      else {
        const next = (active + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
        setActive(next);
        list.current.children[next].scrollIntoView({ block: "nearest" });
      }
    } else if (open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div className={tag ? undefined : "ra-field"} ref={root}>
      {!tag && <span id={`${id}-label`}>{label}</span>}
      <div className="ra-select">
        <button
          type="button"
          role="combobox"
          aria-labelledby={tag ? `${id}-label ${id}-value` : `${id}-label`}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open ? `${id}-${active}` : undefined}
          disabled={disabled}
          onClick={() => (open ? setOpen(false) : show())}
          onKeyDown={onKeyDown}
        >
          {tag && <span id={`${id}-label`}>{label}</span>}
          <span id={`${id}-value`} className={selected || tag ? undefined : "ra-placeholder"}>
            {text || (selected ? selected.label : placeholder)}
          </span>
        </button>
        {open && (
          <ul ref={list} id={`${id}-list`} role="listbox" aria-labelledby={`${id}-label`}>
            {options.map((option, index) => (
              // The keyboard is handled on the button, which points at the active option.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={option.value}
                id={`${id}-${index}`}
                role="option"
                aria-selected={option.value === value}
                className={index === active ? "ra-active" : undefined}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
              >
                {option.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

Select.propTypes = {
  label: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string })).isRequired,
  value: PropTypes.string,
  placeholder: PropTypes.string,
  disabled: PropTypes.bool,
  tag: PropTypes.bool,
  text: PropTypes.string,
  onChange: PropTypes.func.isRequired,
};

export default Select;
