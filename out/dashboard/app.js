
/* ROWS is the board, loaded from data.js before this script. */
var PAGE = 50, page = 0;
function usd(n){if(n>=1e9)return "$"+(n/1e9).toFixed(2)+"B";if(n>=1e6)return "$"+(n/1e6).toFixed(1)+"M";if(n>=1e3)return "$"+(n/1e3).toFixed(1)+"K";return "$"+n;}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function pill(f){return '<span class="pill '+f.toLowerCase()+'">'+f+'</span>';}
function filtered(){
  var q=(document.getElementById("q").value||"").toLowerCase();
  var cat=document.getElementById("cat").value, minT=+(document.getElementById("minTvl").value||0), farm=document.getElementById("farm").value;
  return ROWS.filter(function(r){
    if(q && (r.name+" "+r.slug+" "+r.category).toLowerCase().indexOf(q)<0) return false;
    if(cat && r.category!==cat) return false;
    if(r.tvl_usd<minT) return false;
    if(farm && r.farmability!==farm) return false;
    return true;
  });
}
function render(){
  var list=filtered(), pages=Math.max(1,Math.ceil(list.length/PAGE));
  if(page>=pages)page=pages-1; if(page<0)page=0;
  var slice=list.slice(page*PAGE,(page+1)*PAGE);
  document.getElementById("count").textContent=list.length.toLocaleString("en-US")+" protocols match · page "+(page+1)+" of "+pages;
  document.getElementById("pageInfo").textContent="Page "+(page+1)+" / "+pages;
  document.getElementById("tbody").innerHTML=slice.map(function(r){
    var ch=r.tvl_7d_change_pct;
    var chHtml=ch==null?'<span class="muted">—</span>':('<span class="'+(ch>=0?"pos":"neg")+'">'+(ch>=0?"+":"")+ch.toFixed(1)+"%</span>");
    return '<tr class="row" data-slug="'+esc(r.slug)+'"><td class="rank">'+r.rank+'</td><td class="name">'+esc(r.name)+'<small>'+esc(r.slug)+'</small></td><td>'+esc(r.category)+'</td><td>'+r.chains.length+'</td><td>'+usd(r.tvl_usd)+'</td><td>'+chHtml+'</td><td>'+usd(r.implied_value_usd)+'</td><td><b>'+r.score.toFixed(2)+'</b></td><td>'+pill(r.farmability)+'</td></tr>';
  }).join("");
  document.querySelectorAll("tr.row").forEach(function(tr){tr.addEventListener("click",function(){location.hash="#detail="+tr.getAttribute("data-slug");});});
}
function showDetail(slug){
  var r=ROWS.find(function(x){return x.slug===slug;});
  var bv=document.getElementById("boardView"), dv=document.getElementById("detailView");
  if(!r){bv.style.display="";dv.style.display="none";dv.innerHTML="";return;}
  bv.style.display="none"; dv.style.display="";
  var b=r.score_breakdown;
  function bar(label,v){return '<dt>'+label+'</dt><dd><div class="bar"><i style="width:'+Math.round(v*100)+'%"></i></div><span class="small muted">'+v.toFixed(2)+'</span></dd>';}
  dv.innerHTML='<button class="btn ghost" onclick="goBack()">← Back to board</button>'
  +'<div class="card"><h2 style="margin:6px 0">#'+r.rank+' '+esc(r.name)+' <span class="muted small">'+esc(r.category)+' · score '+r.score.toFixed(2)+' · '+pill(r.farmability)+'</span></h2>'
  +'<p class="muted">'+esc(r.description||"No description listed on DefiLlama.")+'</p>'
  +'<dl class="kv">'
  +'<dt>TVL</dt><dd>'+usd(r.tvl_usd)+(r.tvl_7d_change_pct==null?"":' <span class="'+(r.tvl_7d_change_pct>=0?"pos":"neg")+'">('+(r.tvl_7d_change_pct>=0?"+":"")+r.tvl_7d_change_pct.toFixed(1)+'% / 7d)</span>')+'</dd>'
  +'<dt>Implied launch value</dt><dd><b>'+usd(r.implied_value_usd)+'</b> <span class="muted small">TVL × category multiple</span></dd>'
  +'<dt>Chains</dt><dd>'+(r.chains.map(function(c){return '<span class="tag">'+esc(c)+'</span>';}).join("")||'<span class="muted">—</span>')+'</dd>'
  +'<dt>Listed</dt><dd>'+(r.listed_at||"—")+' · Audits recorded: '+r.audits+'</dd>'
  +'<dt>Links</dt><dd>'+(r.url?'<a href="'+esc(r.url)+'" target="_blank" rel="noopener">'+esc(r.url)+'</a>':"—")+(r.twitter?' · <a href="https://x.com/'+esc(r.twitter)+'" target="_blank" rel="noopener">@'+esc(r.twitter)+'</a>':"")+'</dd>'
  +bar("Value (45%)",b.value)+bar("Growth (20%)",b.growth)+bar("Breadth (10%)",b.breadth)+bar("Recency (10%)",b.recency)+bar("Farmability (15%)",b.farmability)
  +'</dl></div>'
  +'<div class="card"><h3 style="margin:0 0 6px">How to farm it</h3><ol class="plan">'+r.farm_steps.map(function(s){return "<li>"+esc(s)+"</li>";}).join("")+'</ol></div>'
  +(r.risks.length?'<div class="card"><h3 style="margin:0 0 6px">Risks to note</h3><ul>'+r.risks.map(function(s){return "<li>"+esc(s)+"</li>";}).join("")+'</ul></div>':"");
}
function goBack(){location.hash="";}
function route(){
  var h=location.hash||"";
  if(h.indexOf("#detail=")===0){showDetail(decodeURIComponent(h.slice(8)));return;}
  document.getElementById("boardView").style.display="";
  var dv=document.getElementById("detailView"); dv.style.display="none"; dv.innerHTML="";
  if(h.indexOf("#filter=")===0){
    var cat=decodeURIComponent(h.slice(8));
    var sel=document.getElementById("cat");
    if(Array.prototype.some.call(sel.options,function(o){return o.value===cat;})){sel.value=cat;}
  }
  page=0; render();
}
["q","cat","minTvl","farm"].forEach(function(id){document.getElementById(id).addEventListener("input",function(){page=0;render();});});
document.getElementById("prev").addEventListener("click",function(){page--;render();});
document.getElementById("next").addEventListener("click",function(){page++;render();});
window.addEventListener("hashchange",route);
route();
