import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "primereact/button";

/**
 * Sequential reading pager with left sidebar nav (Done / Current / Locked).
 * Optional hierarchical groups via page.groupKey / page.groupLabel (Annex A).
 * Optional `intro` ({ label, content }) is pinned above the pages: always open,
 * not counted in progress, shown first until the reader moves past page 1.
 */
export default function AgreementSectionPager({
  pages = [],
  pageIndex = 0,
  maxUnlockedIndex = 0,
  onSelect,
  onPrev,
  onNext,
  docLabel = "Section",
  showFooterNav = true,
  nextLabel,
  nextDisabled = false,
  nextShortcutLabel = null,
  onNextShortcut = null,
  footerNote = null,
  layout = "sidebar", // sidebar | stack
  intro = null,
  children,
}) {
  const total = pages.length;
  const safeIndex = total > 0 ? Math.min(pageIndex, total - 1) : 0;
  const [showIntro, setShowIntro] = useState(
    Boolean(intro) && pageIndex === 0 && maxUnlockedIndex === 0,
  );
  const introVisible = Boolean(intro) && showIntro;
  const sidebarRef = useRef(null);
  const activeItemRef = useRef(null);

  // Keep the current section visible in the left rail when moving with Next/Prev.
  useEffect(() => {
    const container = sidebarRef.current;
    const item = activeItemRef.current;
    if (!container || !item) return;
    const cRect = container.getBoundingClientRect();
    const iRect = item.getBoundingClientRect();
    const pad = 16;
    let delta = 0;
    if (iRect.top < cRect.top + pad) {
      delta = iRect.top - (cRect.top + pad);
    } else if (iRect.bottom > cRect.bottom - pad) {
      delta = iRect.bottom - (cRect.bottom - pad);
    }
    if (!delta) return;
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({
      top: Math.max(0, container.scrollTop + delta),
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [safeIndex, introVisible, maxUnlockedIndex, pages.length]);

  useEffect(() => {
    if (pageIndex > 0) setShowIntro(false);
    // Recalled SGHAs open fully unlocked; don't keep the Parties intro pinned.
    if (maxUnlockedIndex > 0) setShowIntro(false);
  }, [pageIndex, maxUnlockedIndex]);
  const progressPct =
    total > 0 ? Math.round(((safeIndex + 1) / total) * 100) : 0;
  const current = pages[safeIndex] || null;

  const groups = useMemo(() => {
    const map = new Map();
    pages.forEach((page, index) => {
      const gKey = page.groupKey != null ? String(page.groupKey) : "_flat";
      if (!map.has(gKey)) {
        map.set(gKey, {
          key: gKey,
          label: page.groupLabel || (gKey === "_flat" ? docLabel : `Section ${gKey}`),
          items: [],
        });
      }
      map.get(gKey).items.push({ page, index });
    });
    return [...map.values()];
  }, [pages, docLabel]);

  const hierarchical = groups.length > 1 || (groups[0] && groups[0].key !== "_flat");

  const groupMeta = useMemo(() => {
    if (!hierarchical || !current) return null;
    const gKey = current.groupKey != null ? String(current.groupKey) : null;
    if (!gKey) return null;
    const group = groups.find((g) => g.key === gKey);
    if (!group) return null;
    const localIdx = group.items.findIndex((it) => it.index === safeIndex);
    const groupOrdinal = groups.findIndex((g) => g.key === gKey) + 1;
    return {
      groupOrdinal,
      groupCount: groups.length,
      localOrdinal: localIdx + 1,
      localCount: group.items.length,
      groupLabel: group.label,
    };
  }, [hierarchical, current, groups, safeIndex]);

  const statusIcon = (index) => {
    const locked = index > maxUnlockedIndex;
    const isCurrent = index === safeIndex;
    // Anything already reached stays ticked when the user jumps back to an earlier section.
    const doneMark = !locked && !isCurrent;
    if (locked) return <i className="pi pi-lock" style={{ fontSize: 11 }} />;
    if (doneMark) {
      return (
        <i className="pi pi-check-circle text-success" style={{ fontSize: 11 }} />
      );
    }
    if (isCurrent) {
      return (
        <i className="pi pi-circle-fill text-warning" style={{ fontSize: 11 }} />
      );
    }
    return <i className="pi pi-circle" style={{ fontSize: 11 }} />;
  };

  const groupStatus = (group) => {
    const indices = group.items.map((it) => it.index);
    const min = Math.min(...indices);
    const max = Math.max(...indices);
    if (indices.includes(safeIndex)) return "current";
    if (min > maxUnlockedIndex) return "locked";
    if (max <= maxUnlockedIndex) return "done";
    return "unlocked";
  };

  const renderNavItem = ({ page, index }, nested = false) => {
    const isCurrent = !introVisible && index === safeIndex;
    const locked = index > maxUnlockedIndex;
    return (
      <button
        key={page.key || index}
        ref={isCurrent ? activeItemRef : null}
        type="button"
        className={`asp-nav-item ${nested ? "is-nested" : ""} ${
          isCurrent ? "is-current" : ""
        } ${locked ? "is-locked" : ""}`}
        disabled={locked}
        onClick={() => {
          if (locked) return;
          setShowIntro(false);
          if (typeof onSelect === "function") onSelect(index);
        }}
        title={locked ? "Finish previous sections first" : page.label}
      >
        <span className="asp-nav-icon">{statusIcon(index)}</span>
        <span className="asp-nav-label">{page.label}</span>
        {page.badge || null}
      </button>
    );
  };

  const introNavItem = intro && (
    <button
      ref={introVisible ? activeItemRef : null}
      type="button"
      className={`asp-nav-item asp-nav-item--intro ${introVisible ? "is-current" : ""}`}
      onClick={() => setShowIntro(true)}
      title={intro.label}
    >
      <span className="asp-nav-icon">
        <i className="pi pi-info-circle" style={{ fontSize: 11 }} />
      </span>
      <span className="asp-nav-label">{intro.label}</span>
    </button>
  );

  const sidebar = total > 0 && (
    <nav ref={sidebarRef} className="asp-sidebar" aria-label={`${docLabel} navigation`}>
      <div className="asp-sidebar__title">{docLabel}</div>
      {introNavItem}
      {hierarchical
        ? groups.map((group) => {
            const st = groupStatus(group);
            const expanded =
              st === "current" ||
              group.items.some((it) => it.index <= maxUnlockedIndex);
            return (
              <div key={group.key} className={`asp-group is-${st}`}>
                <div className="asp-group__header">
                  <span className="asp-nav-icon" aria-hidden>
                    {st === "locked" ? (
                      <i className="pi pi-lock" style={{ fontSize: 11 }} />
                    ) : st === "done" ? (
                      <i
                        className="pi pi-check-circle text-success"
                        style={{ fontSize: 11 }}
                      />
                    ) : st === "current" ? (
                      <i
                        className="pi pi-circle-fill text-warning"
                        style={{ fontSize: 11 }}
                      />
                    ) : (
                      <i className="pi pi-circle" style={{ fontSize: 11 }} />
                    )}
                  </span>
                  <span className="asp-group__label">{group.label}</span>
                </div>
                {expanded && (
                  <div className="asp-group__items">
                    {group.items.map((it) => renderNavItem(it, true))}
                  </div>
                )}
              </div>
            );
          })
        : pages.map((page, index) => renderNavItem({ page, index }))}
    </nav>
  );

  const progressHeader = (
    <div className="asp-progress">
      <div className="asp-progress__text small text-muted">
        {introVisible ? (
          <>
            {docLabel} · {intro.label}
          </>
        ) : groupMeta ? (
          <>
            Section {groupMeta.groupOrdinal} of {groupMeta.groupCount}, subsection{" "}
            {groupMeta.localOrdinal} of {groupMeta.localCount}
            <span className="ms-1">
              · {docLabel} · {safeIndex + 1} of {total}
            </span>
          </>
        ) : (
          <>
            {docLabel} {total > 0 ? safeIndex + 1 : 0} of {total}
            {current?.label ? <span className="ms-1">· {current.label}</span> : null}
          </>
        )}
      </div>
      <div className="asp-progress__bar" aria-hidden>
        <div className="asp-progress__fill" style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  );

  const firstLabel = pages[0]?.label;
  const introFooter = (
    <div className="asp-footer d-flex justify-content-end gap-2 mt-3">
      <Button
        icon="pi pi-arrow-right"
        iconPos="right"
        className="py-2"
        severity="warning"
        onClick={() => setShowIntro(false)}
        label={safeIndex === 0 && firstLabel ? `Continue to ${firstLabel}` : "Continue reading"}
      />
    </div>
  );

  const body = introVisible ? intro.content : children;

  const footer = introVisible ? (
    introFooter
  ) : (
    showFooterNav && (
      <div className="asp-footer d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3">
        <Button
          icon="pi pi-arrow-left"
          className="py-2"
          severity="secondary"
          outlined
          disabled={safeIndex <= 0 && !intro}
          onClick={() => {
            if (safeIndex <= 0 && intro) {
              setShowIntro(true);
              return;
            }
            if (typeof onPrev === "function") onPrev();
          }}
          label={safeIndex <= 0 && intro ? intro.label : "Previous section"}
        />
        {footerNote ? (
          <div className="small text-muted text-center flex-grow-1">
            {footerNote}
          </div>
        ) : null}
        <div className="d-flex flex-wrap align-items-center gap-2 ms-auto">
          {nextShortcutLabel && typeof onNextShortcut === "function" && (
            <Button
              icon="pi pi-angle-double-right"
              iconPos="right"
              className="py-2"
              severity="warning"
              outlined
              onClick={onNextShortcut}
              label={nextShortcutLabel}
            />
          )}
          <Button
            icon="pi pi-arrow-right"
            iconPos="right"
            className="py-2"
            severity="warning"
            disabled={
              nextDisabled ||
              (total > 0 && safeIndex >= total - 1 && !nextLabel)
            }
            onClick={() => typeof onNext === "function" && onNext()}
            label={
              nextLabel ||
              (safeIndex >= total - 1 ? "End of sections" : "Next section")
            }
          />
        </div>
      </div>
    )
  );

  if (layout !== "sidebar") {
    return (
      <div className="agreement-section-pager layout-stack">
        {progressHeader}
        {sidebar}
        <div className="asp-body mb-3">{body}</div>
        {footer}
      </div>
    );
  }

  return (
    <div className="agreement-section-pager layout-sidebar">
      {sidebar}
      <div className="asp-main">
        {progressHeader}
        <div className="asp-body">{body}</div>
        {footer}
      </div>
    </div>
  );
}
