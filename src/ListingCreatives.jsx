const creatives = [
  { height: 210, script: "<script id='popupJS' src='https://chaturbate.com/creative/im/1.js?c=0&amp;filename=cb_im_female_240x210_02.gif&amp;height=210&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track'></script>" },
  { height: 280, script: "<script id='popupJS' src='https://chaturbate.com/creative/im/1.js?c=0&amp;filename=cb_im_female_240x280_04.gif&amp;height=280&amp;width=240&amp;wm=xrPIB&amp;tour=Lc8u&amp;track=track'></script>" },
  { height: 300, script: "<script id='popupJS' src='https://chaturbate.com/creative/im/1.js?c=0&amp;filename=cb_im_female_240x300_09.gif&amp;height=300&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track'></script>" },
];

export default function ListingCreatives({ enabled }) {
  if (!enabled) return null;
  return <section className="listing-creatives" aria-label="Sponsored">
    <span>Sponsored</span>
    <div className="listing-creatives-grid">
      {creatives.map(({ height, script }) => <iframe key={height} title={`Live affiliate creative ${height}`}
        srcDoc={`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">${script}</body></html>`}
        width="240" height={height} loading="lazy" referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-top-navigation-by-user-activation"/>)}
    </div>
  </section>;
}
