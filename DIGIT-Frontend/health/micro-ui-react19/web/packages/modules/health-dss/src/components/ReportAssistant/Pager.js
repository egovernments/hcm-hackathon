import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import { measured } from "../../hooks/reportAssistant/measured";
import { pageAt, pageNumbers } from "../../services/reportAssistant/pages";

const measurePager = measured("--ra-pager");

/** Previous, the page numbers and Next, then which rows are shown. `first` is the index of a row on the page. */
const Pager = ({ first, size, total, onFirst }) => {
  const { t } = useTranslation();
  const { page, pages, from, to } = pageAt(first, size, total);
  const go = (next) => next >= 1 && next <= pages && onFirst((next - 1) * size);
  // Not "disabled", which would drop the keyboard's place on the last page.
  const step = (next, key, arrow) => (
    <button type="button" aria-label={t(key)} aria-disabled={next < 1 || next > pages} onClick={() => go(next)}>
      {arrow}
    </button>
  );

  return (
    <div ref={measurePager} className="ra-pager">
      {pages > 1 && (
        <nav aria-label={t(RA.PAGES)}>
          {step(page - 1, RA.PAGE_PREVIOUS, "‹")}
          {pageNumbers(page, pages).map((number, index) =>
            number ? (
              <button key={number} type="button" aria-label={t(RA.PAGE).replace("{page}", number)} aria-current={number === page ? "page" : undefined} onClick={() => go(number)}>
                {number}
              </button>
            ) : (
              <span key={`gap-${index}`} aria-hidden="true">
                …
              </span>
            ),
          )}
          {step(page + 1, RA.PAGE_NEXT, "›")}
        </nav>
      )}
      <p role="status">{t(RA.PAGE_ROWS).replace("{from}", from + 1).replace("{to}", to).replace("{total}", total)}</p>
    </div>
  );
};

Pager.propTypes = {
  first: PropTypes.number.isRequired,
  size: PropTypes.number.isRequired,
  total: PropTypes.number.isRequired,
  onFirst: PropTypes.func.isRequired,
};

export default Pager;
