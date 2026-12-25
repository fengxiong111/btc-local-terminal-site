/* BTC one-winner display; Binance public data, no keys/orders. */
(function(){
  "use strict";
  var CACHE_KEY="btc-local-terminal-option-v1";
  var ROOT="https://raw.githubusercontent.com/fengxiong111/btc-local-terminal-site/main/best-option.json";
  var snapshots={github:null,browser:null};
  var scanError="";
  var scanning=false;
  var lastAttemptAt=0;
  var retryAfter=0;
  var MAX_AGE=25*60*1000;
  var diagnostics={source:"none",browserScan:"PENDING",lastError:"",lastScanAt:0};
  window.__BEST_OPTION_DIAGNOSTICS__=diagnostics;

  function isFresh(x){
    var ts=Date.now();
    return !!(x && x.schema==="tce-best-option-v1" &&
      Number.isFinite(x.generated_at_ms) && x.generated_at_ms>0 &&
      x.generated_at_ms<=ts+60000 && ts-x.generated_at_ms<MAX_AGE &&
      Number.isFinite(x.expires_at_ms) && x.expires_at_ms>ts);
  }
  function readCache(){
    try{
      var raw=window.localStorage.getItem(CACHE_KEY);
      if(!raw)return null;
      var parsed=JSON.parse(raw);
      return isFresh(parsed)?parsed:null;
    }catch(e){return null;}
  }
  function writeCache(snap){
    if(!isFresh(snap))return;
    try{window.localStorage.setItem(CACHE_KEY,JSON.stringify(snap));}catch(e){}
  }
  function chosen(){
    var candidates=[snapshots.github,snapshots.browser].filter(isFresh);
    var valid=candidates.filter(function(x){
      return x.state==="SHADOW" && x.candidate && x.candidate.expiry_ms>Date.now();
    });
    var ranked=valid.length?valid:candidates;
    ranked.sort(function(a,b){return b.generated_at_ms-a.generated_at_ms;});
    return ranked[0]||null;
  }
  function renderLadder(){
    var root=document.querySelector("[data-option-ladder]");
    var meta=document.querySelector("[data-option-ladder-meta]");
    if(!root)return;
    var sources=[snapshots.github,snapshots.browser].filter(function(x){
      return isFresh(x)&&x.straddle_ladder&&x.straddle_ladder.schema==="btc-atm-straddle-ladder-v1";
    }).sort(function(a,b){return b.generated_at_ms-a.generated_at_ms;});
    var best=sources[0]||null,ladder=best&&best.straddle_ladder;
    var valid=best&&ladder&&ladder.schema==="btc-atm-straddle-ladder-v1"&&
      Array.isArray(ladder.rows)&&ladder.rows.some(function(x){return x.verified_depth===true &&
        x.expiry_ms>Date.now()&&Number.isFinite(x.all_in_cost_usd)&&
        Number.isFinite(x.breakeven_low_usd)&&Number.isFinite(x.breakeven_high_usd);});
    var frag=document.createDocumentFragment();
    if(!valid){
      var tr=document.createElement("tr"),td=document.createElement("td");
      td.colSpan=5;
      td.textContent=scanning?"正在核验真实盘口…":
        best&&best.state==="BLOCKED_DATA"?"行情受阻":"暂无有效双买数据";
      tr.appendChild(td);frag.appendChild(tr);
      root.replaceChildren(frag);
      if(meta)meta.textContent="没有可验证报价时不使用历史数据";
      return;
    }
    function fmt(x){return Math.round(x).toLocaleString("en-US");}
    ladder.rows.filter(function(x){return x.verified_depth===true &&
      x.expiry_ms>Date.now()&&Number.isFinite(x.all_in_cost_usd)&&
      Number.isFinite(x.breakeven_low_usd)&&Number.isFinite(x.breakeven_high_usd);
    }).slice(0,5).forEach(function(x){
      var tr=document.createElement("tr"),date=new Date(x.expiry_ms);
      var fields=[
        String(date.getUTCMonth()+1).padStart(2,"0")+"/"+String(date.getUTCDate()).padStart(2,"0"),
        String(x.call_strike)+"C / "+String(x.put_strike)+"P",
        Number(x.all_in_cost_usd).toFixed(2)+"U",
        fmt(x.breakeven_high_usd),
        fmt(x.breakeven_low_usd)
      ];
      fields.forEach(function(value,i){
        var td=document.createElement("td");
        td.textContent=value;
        if(i===3)td.className="option-up";
        if(i===4)td.className="option-down";
        tr.appendChild(td);
      });
      frag.appendChild(tr);
    });
    root.replaceChildren(frag);
    if(meta)meta.textContent="按交易所最小量计算 · 含估算开仓费 · 到期美元等值回本价 · 非买入建议";
  }

  function render(){
    renderLadder();
    var root=document.getElementById("best-option-card");
    if(!root) return;
    var name=root.querySelector("[data-option-name]");
    var expiry=root.querySelector("[data-option-date]");
    if(!name||!expiry)return;
    var best=chosen(),c=best&&best.candidate;
    var valid=best&&best.state==="SHADOW"&&c&&c.expiry_ms>Date.now()&&
      Number.isFinite(c.call_strike)&&Number.isFinite(c.put_strike);
    if(valid){
      var d=new Date(c.expiry_ms);
      name.textContent=String(c.call_strike)+"C / "+String(c.put_strike)+"P";
      expiry.textContent=String(d.getUTCMonth()+1).padStart(2,"0")+
        "/"+String(d.getUTCDate()).padStart(2,"0");
      root.dataset.marketState="live";
      diagnostics.source=best.source||"github";
      root.title="筛选第一候选，不代表已证明正期望或允许交易";
      return;
    }
    name.textContent="CASH";
    if(best){
      expiry.textContent=best.state==="BLOCKED_DATA"?
        (scanError || (/451/.test(best.reason||"") ? "服务端地区限制(451)" : "行情受阻")):
        best.state==="NO_FEASIBLE_CANDIDATE"?"暂无合格组合":"证据未通过";
    }else if(scanning){
      expiry.textContent="扫描期权行情…";
    }else if(scanError){
      expiry.textContent=scanError;
    }else{
      expiry.textContent="尚无有效报价";
    }
    root.dataset.marketState="stale";
  }
  window.__BEST_OPTION_RENDER__=render;

  // Instant 0ms paint from localStorage if a fresh snapshot is already cached.
  var cachedSnap=readCache();
  if(cachedSnap){
    snapshots.github=cachedSnap;
    render();
  }

  async function getJson(url,timeout=6000){
    var controller=new AbortController();
    var timer=setTimeout(function(){controller.abort();},timeout);
    try{
      var r=await fetch(url,{cache:"no-store",mode:"cors",signal:controller.signal});
      if(!r.ok)throw Error("HTTP "+r.status);
      return await r.json();
    }finally{clearTimeout(timer);}
  }
  function firstFresh(promises){
    return new Promise(function(resolve){
      var pending=promises.length,done=false;
      if(!pending){resolve(null);return;}
      promises.forEach(function(p){
        p.then(function(val){
          if(!done && isFresh(val)){done=true;resolve(val);}
          else if(--pending===0 && !done)resolve(null);
        },function(){
          if(--pending===0 && !done)resolve(null);
        });
      });
    });
  }
  async function readGithub(){
    var bucket=Math.floor(Date.now()/120000);
    // Race same-origin GitHub Pages (reuses HTTP/2 connection, ~20ms) against raw.githubusercontent.
    var fast=await firstFresh([
      getJson("./best-option.json?t="+bucket,4000).then(function(x){if(x)x.source="same-origin";return x;}),
      getJson(ROOT+"?t="+bucket,5000).then(function(x){if(x)x.source="github";return x;})
    ]);
    if(fast){
      snapshots.github=fast;
      writeCache(fast);
      render();
      return;
    }
    // Secondary parallel fallback only if both primary sources failed or were stale.
    var fallback=await firstFresh([
      getJson("https://cdn.jsdelivr.net/gh/fengxiong111/btc-local-terminal-site@main/best-option.json?t="+bucket,4500).then(function(x){if(x)x.source="cdn";return x;}),
      getJson("https://api.github.com/repos/fengxiong111/btc-local-terminal-site/contents/best-option.json?ref=main&t="+bucket,5000).then(function(env){
        if(!env || env.encoding!=="base64" || !env.content)return null;
        var bytes=Uint8Array.from(atob(env.content.replace(/\s/g,"")),function(x){return x.charCodeAt(0);});
        var json=JSON.parse(new TextDecoder().decode(bytes));
        if(json)json.source="github-api";
        return json;
      })
    ]);
    if(fallback){
      snapshots.github=fallback;
      writeCache(fallback);
      render();
    }
  }
  async function directScan(){
    if(scanning || Date.now()<retryAfter || Date.now()-lastAttemptAt<5*60*1000){render();return;}
    lastAttemptAt=Date.now();scanning=true;scanError="";render();
    const roots={BINANCE:"https://eapi.binance.com/eapi/v1/",
      OKX:"https://www.okx.com/api/v5/",DERIBIT:"https://www.deribit.com/api/v2/"};
    try {
      const [mod,core,ladderLib]=await Promise.all([
        import("./best-option-venues.mjs"),
        import("./best-option-core.mjs"),
        import("./straddle-ladder-core.mjs")
      ]);
      var rv=null;
      var rvPromise=getJson(roots.OKX+"market/history-candles?instId=BTC-USDT&bar=1D&limit=36",5000).then(function(hist){
        const bars=hist.code==="0" && Array.isArray(hist.data)?
          hist.data.filter(x=>String(x[8])==="1").sort((a,b)=>Number(a[0])-Number(b[0])):[];
        var computed=[7,14,30].map(x=>core.annualizedRv(bars,x));
        if(computed.every(x=>Number.isFinite(x)&&x>0))rv=computed;
      }).catch(function(){});
      async function attempt(venue){
        var root=roots[venue],adapter;
        if(venue==="OKX"){
          const [instruments,tickers,greeks,index]=await Promise.all([
            getJson(root+"public/instruments?instType=OPTION&instFamily=BTC-USD"),
            getJson(root+"market/tickers?instType=OPTION&instFamily=BTC-USD"),
            getJson(root+"public/opt-summary?instFamily=BTC-USD"),
            getJson(root+"market/index-tickers?instId=BTC-USD")]);
          adapter=mod.normalizeOKX({instruments,tickers,greeks,index},Date.now());
        }else if(venue==="DERIBIT"){
          const [instruments,summaries]=await Promise.all([
            getJson(root+"public/get_instruments?currency=BTC&kind=option&expired=false"),
            getJson(root+"public/get_book_summary_by_currency?currency=BTC&kind=option")]);
          adapter=mod.normalizeDeribit({instruments,summaries},Date.now());
        }else {
          const [exchangeInfo,marks,tickers,index]=await Promise.all([
            getJson(root+"exchangeInfo"),getJson(root+"mark"),
            getJson(root+"ticker"),getJson(root+"index?underlying=BTCUSDT")]);
          adapter=mod.normalizeBinance({exchangeInfo,marks,tickers,index});
        }
        await rvPromise;
        const pairs=mod.rankVenue(adapter,rv,Date.now()).slice(0,3),passed=[],ladder=[],cache=new Map();
        async function depth(symbol){
          if(cache.has(symbol))return cache.get(symbol);
          var url=venue==="OKX"?
            root+"market/books?instId="+encodeURIComponent(symbol)+"&sz=10":
            venue==="DERIBIT"?
            root+"public/get_order_book?instrument_name="+encodeURIComponent(symbol)+"&depth=10":
            root+"depth?symbol="+encodeURIComponent(symbol)+"&limit=10";
          var p=getJson(url,5000).then(function(json){
            return venue==="OKX"?mod.normalizeOKXBook(json,adapter.spot):
              venue==="DERIBIT"?mod.normalizeDeribitBook(json,adapter.spot):
              mod.normalizeBinanceBook(json);
          });
          cache.set(symbol,p);return p;
        }
        // Fetch pair depths in parallel instead of sequentially.
        await Promise.all(pairs.map(async function(pair){
          try{
            const books=await Promise.all([depth(pair.call.symbol),depth(pair.put.symbol)]);
            const valid=mod.verifyVenuePair(pair,books[0],books[1],Date.now());
            if(valid)passed.push(valid);
          }catch(e){if(/HTTP (418|429)/.test(String(e)))throw e;}
        }));
        const shortlist=ladderLib.shortlistStraddles(adapter,Date.now());
        const expiryIds=[...new Set(shortlist.map(x=>x.expiry_ms))].slice(0,6);
        const byExpiry=new Map();
        for(const item of shortlist){
          if(!expiryIds.includes(item.expiry_ms))continue;
          const arr=byExpiry.get(item.expiry_ms)||[];
          if(arr.length<2){arr.push(item);byExpiry.set(item.expiry_ms,arr);}
        }
        // Validate expiries concurrently instead of serially.
        await Promise.all([...byExpiry.values()].map(async function(items){
          for(const item of items){
            try{
              const books=await Promise.all([depth(item.call.symbol),depth(item.put.symbol)]);
              const row=ladderLib.validateStraddle(item,books[0],books[1],Date.now());
              if(row){ladder.push(row);break;}
            }catch(e){
              if(/HTTP (418|429)/.test(String(e)))throw e;
            }
          }
        }));
        return {passed,ladder};
      }
      var names=["OKX","DERIBIT","BINANCE"];
      var outcomes=await Promise.allSettled(names.map(x=>attempt(x)));
      var candidates=[],ladderRows=[],errors=[];
      for(var i=0;i<outcomes.length;i++){
        if(outcomes[i].status==="fulfilled"){
          candidates.push(...outcomes[i].value.passed);
          ladderRows.push(...outcomes[i].value.ladder);
        }else errors.push(names[i]+": "+String(outcomes[i].reason));
      }
      var winner=mod.chooseAcrossVenues(candidates,snapshots.browser);
      var snap=mod.snapshotFromVenues(winner,Date.now(),candidates.length,rv,
        {venues_checked:names,venues_responded:names.filter((x,i)=>outcomes[i].status==="fulfilled")});
      if(outcomes.every(x=>x.status==="rejected"))snap.state="BLOCKED_DATA";
      snap.straddle_ladder={
        schema:"btc-atm-straddle-ladder-v1",
        generated_at_ms:snap.generated_at_ms,
        state:ladderRows.length?"SHADOW":"BLOCKED_DATA",
        rows:ladderLib.chooseFive(ladderRows,Date.now()),
        decision:"CASH",source:"BROWSER_VERIFIED_PUBLIC_L2"
      };
      snap.source="browser-multi-venue";
      snapshots.browser=snap;diagnostics.browserScan=snap.state;
      diagnostics.lastScanAt=Date.now();diagnostics.lastError=errors.join("; ");
      if(snap.state==="SHADOW")writeCache(snap);
      scanError=errors.length===names.length?"所有公开接口不可达":"";
      if(errors.some(x=>/HTTP (418|429)/.test(x)))retryAfter=Date.now()+30*60*1000;
    }catch(error){
      diagnostics.browserScan="BLOCKED_DATA";diagnostics.lastError=String(error);
      scanError="多交易所行情受阻";
    }finally{scanning=false;render();}
  }
  async function refresh(){
    await readGithub();
    var githubAge=snapshots.github?Date.now()-snapshots.github.generated_at_ms:Infinity;
    if(!isFresh(snapshots.github) || snapshots.github.state!=="SHADOW" ||
       githubAge>5*60*1000){
      // If we already rendered a fresh snapshot, defer heavy multi-venue scan to idle.
      if(isFresh(snapshots.github) && typeof window.requestIdleCallback==="function"){
        window.requestIdleCallback(function(){directScan();},{timeout:2000});
      }else{
        await directScan();
      }
    }else render();
  }
  refresh();
  window.setInterval(refresh,5*60*1000);
  document.addEventListener("visibilitychange",function(){if(!document.hidden)refresh();});
})();
