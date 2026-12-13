// Local illustrations only. One shared SVG sprite per document. No fixture
// value is interpolated into markup, gradients, element IDs or external URLs.
(() => {
  'use strict';
  const ns='sl-studio-art-v1-';
  const tag=(id,body)=>`<g id="${ns}${id}">${body}</g>`;
  const use=(id,attrs='')=>`<use href="#${ns}${id}" ${attrs}/>`;
  const ink='#181b21',cream='#fffdf5',white='#f9fbfe',navy='#183666';
  // Cloth, accent, sleeves, rib, piping, panel motif, neckline.
  const wardrobe=[
    ['#142a55','#ba263b','#15284c','#c82a3b','#f2e9db','stripe','vee'],
    ['#176448',cream,'#176448',cream,'#184839','hoop','round'],
    ['#5b3786','#8261ae','#4d267b',cream,'#6b448d','pin','polo'],
    ['#243550','#e0b763','#243550','#dfb35b',navy,'edge','round'],
    ['#cf2530',cream,'#d72c32',cream,'#981326','pipe','polo'],
    ['#f7be30',ink,ink,ink,'#ffd44a','stripe','vee'],
    ['#255fcd',cream,'#255fcd',cream,'#2055bb','pipe','round'],
    ['#86c7e9',white,'#8dcfee',white,'#376997','pin','round'],
    ['#af1833','#7c0926','#ae1532','#700c25','#ffe4cd','shadow','round'],
    ['#9fc9e1','#d4e5ef','#9fc9e1','#eef5f7','#455e82','shadow','polo'],
    [ink,'#ececeb',ink,ink,cream,'stripe','polo'],
    ['#f28a32',ink,'#f28a32',ink,'#fb9c49','edge','round'],
    [cream,ink,cream,ink,cream,'edge','polo'],
    ['#eab3bd',ink,'#eab3bd',ink,'#efc9cd','pin','vee'],
    ['#e59523',ink,ink,ink,'#f6ae33','stripe','round'],
    ['#159782','#f4e3b2','#159782','#154839','#efd7ae','pipe','vee'],
    [white,'#1950ad',white,'#204298','#d83049','chest','round'],
    [white,'#d0333f',white,'#b82229',cream,'stripe','vee'],
    ['#932f43','#693249','#91c8e3','#922d40','#94c4d2','shadow','vee'],
    ['#1255aa',ink,'#1c478e',ink,'#4e86d4','stripe','round'],
    [cream,'#167252',cream,'#176448','#fff7db','chest','polo'],
    ['#f7c334','#17468b','#f9c638','#164491','#f8ca39','edge','vee'],
    ['#c82131',ink,'#1c191d',ink,'#ef3738','hoop','vee'],
    ['#d02331',cream,cream,cream,'#b82229','pipe','round']
  ];

  // FNV-1a, with upper bits folded in before choosing a palette. No role,
  // opponent, feed, match ID or score participates in this choice.
  function kit(name) {
    const key=typeof name==='string'?name.toLowerCase().normalize('NFD')
      .replace(/\p{M}+/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim():'';
    let h=2166136261;
    for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
    return 'kit-'+(((h^(h>>>15))>>>0)%wardrobe.length);
  }

  const sportArt=new Map([
    ['basket','basket'],['basketball','basket'],['tennis','tennis'],['tenis','tennis'],
    ['table_tennis','paddles'],['badminton','shuttle'],['squash','squash'],
    ['hockey','hockey'],['ice_hockey','hockey'],['bandy','field'],['floorball','field'],['field_hockey','field'],
    ['volleyball','volley'],['gaelic_sports','volley'],['handball','handball'],
    ['baseball','baseball'],['cricket','cricket'],['rugby','rugby'],['rugby_league','rugby'],
    ['rugby_union','rugby'],['american_football','gridiron'],['australian_rules','rugby'],
    ['esports','pad'],['darts','darts'],['snooker','snooker'],['mma','gloves'],['boxing','gloves']
  ]);
  const shirts=new Set(['futbol','football','soccer','futsal']);
  const paint=id=>`url(#${ns}${id})`;
  const gradient=(id,stops,radial=false)=>{
    const node=radial?'radialGradient':'linearGradient';
    const direction=radial?'cx="32%" cy="24%" r="80%"':'';
    return `<${node} id="${ns}${id}" ${direction}>`+
      stops.map(([offset,color,alpha=1])=>`<stop offset="${offset}%" stop-color="${color}" stop-opacity="${alpha}"/>`).join('')+
      `</${node}>`;
  };

  function shirtShapes(){
    const silhouette='M-16 5Q-11 3 0 3Q10 3 16 5L39 12Q47 14 50 20L65 50Q65.6 51.4 64 52L46 61Q44 62 43 60L37.5 48Q36.5 59 37 71L38 96Q38 104 39.5 113L40 124Q40 126 38 126.3C19 129 7 126.8 -4 128C-18 129.6 -28 127.2 -38.5 126.5Q-40.5 126 -40 124L-39.5 114Q-38 103 -38 96L-37 74Q-36 56 -37.5 48L-43 60Q-44 62 -46 61L-64 52Q-65.6 51.4 -65 50L-50 20Q-47 14 -39 12Z';
    const body='M-41 10Q-34 25 -37.6 49L-43 132H43L37.6 49Q34 25 41 10L0 -3Z';
    const hem='M-41 122C-28 122 -21 125 -5 123.6C8 122 22 125 41 121.7';
    const arm='M41 10Q34 25 37.6 49L43 65L70 53L50 12Z';
    const cuff='M42 54.7L63.6 44.1L68 53L45 64Z';
    const both=id=>use(id)+use(id,'transform="scale(-1 1)"');
    const shadow='#101827',sun='#fff';
    const motifs={
      stripe:`<path d="M-38 0h11v132h-11zM-16 0h11l1 132h-12zM6 0h11l1 132H6zM28 0h11v132H28Z"/>`,
      hoop:`<path d="M-42 15H42M-42 40H42M-42 65H42M-42 90H42M-42 115H42" stroke="currentColor" stroke-width="12"/>`,
      pin:`<path d="M-35 0v132M-25 0v132M-15 0v132M-5 0v132M5 0v132M15 0v132M25 0v132M35 0v132" stroke="currentColor" stroke-width="1.5"/>`,
      shadow:use('pin','opacity=".25"')+`<path d="M-30 0v132M-20 0v132M-10 0v132M0 0v132M10 0v132M20 0v132M30 0v132" stroke="currentColor" stroke-width="5" opacity=".17"/>`,
      chest:`<path d="M-40 29H40V39H-40Z"/>`,
      edge:`<path d="M-42 26L-32 58L-34 127H-42ZM42 26L32 58L34 127H42Z"/>`,
      pipe:`<path d="M-40 12Q-27 21 -34 54L-36 130M40 12Q27 21 34 54L36 130" stroke="currentColor" fill="none" stroke-width="1.6"/>`
    };
    return gradient('fabric',[[0,shadow,.31],[7,sun,.09],[15,shadow,.1],[20,sun,.09],[29,shadow,.07],[45,sun,.07],[67,shadow,.05],[76,sun,.11],[84,shadow,.1],[90,sun,.08],[100,shadow,.33]])+
      gradient('cap',[[0,shadow,.43],[45,sun,.13],[65,sun,.06],[100,shadow,.31]])+
      gradient('crease',[[0,shadow,0],[46,shadow,.23],[51,sun,.16],[100,sun,0]])+
      `<clipPath id="${ns}outline"><path d="${silhouette}"/></clipPath>
        <clipPath id="${ns}body"><path d="${body}"/></clipPath>
        <path id="${ns}shape" d="${silhouette}"/>
        <path id="${ns}arm" d="${arm}"/>
        <path id="${ns}cuff" d="${cuff}"/>
        <path id="${ns}rim" d="M42 57L65 45.9M44 60L66 49" stroke-width="1.3"/>
        <path id="${ns}piping" d="M14 7Q28 11 41 15Q46 16.8 49.5 24" fill="none" stroke-width="2.4"/>`+
      Object.entries(motifs).map(([name,value])=>tag(name,value)).join('')+
      tag('arm-light',`<path d="${arm}" fill="${paint('cap')}"/>
        <path d="M37 50Q39 36 52 28Q42 36 42 57Z" fill="${shadow}" opacity=".21"/>
        <path d="M40 10Q34.7 25 37.6 49M42 55L64 44" fill="none" stroke="${shadow}" opacity=".41"/>
        <path d="M13 5L40 13Q47 15.4 48.5 20" fill="none" stroke="white" opacity=".48"/>`)+
      tag('arms',both('arm'))+tag('cuffs',both('cuff'))+tag('rims',both('rim'))+tag('shoulders',both('piping'))+
      tag('light',both('arm-light')+`<path d="${body}" fill="${paint('fabric')}"/>
        <path d="M-37 48Q-33 52 -7 63Q-28 58 -38 51ZM37 47Q27 55 9 61Q31 54 38 53Z" opacity=".13"/>
        <path d="M-37 47Q-31 50 -11 56Q-30 54 -38 52ZM38 52Q28 58 16 60Q29 59 38 54Z" fill="white" opacity=".17"/>
        <path d="M-28 80Q-31 116 -40 124L-21 124Z" fill="${paint('crease')}"/>
        <path d="M8 68Q22 90 8 130L22 133Q18 83 8 68Z" fill="${paint('crease')}" opacity=".72"/>
        <path d="M28 103L36 88L41 120L22 128Z" fill="${paint('crease')}"/>
        <path d="${hem}" fill="none" stroke="${shadow}" opacity=".28"/>
        <path d="${hem}" fill="none" stroke="white" stroke-dasharray="1.8 1.2" opacity=".5"/>`)+
      ['vee','round','polo'].map(neck=>{
        const round=neck==='round';
        const rim=round?'M-15 4C-14 22 14 22 15 4':'M-15 4Q-9 12 0 19Q9 12 15 4';
        return tag(neck,`<path d="${rim}Q0 0 -15 4Z" fill="${shadow}" opacity=".68"/>
          <path d="M-14 4Q0 1 14 4" stroke="currentColor" stroke-width="4" fill="none"/>
          <path d="M-3.5 6H3.5V9.4H-3.5Z" fill="white" opacity=".85"/>
          <path d="${rim}" fill="none" stroke="${shadow}" stroke-width="6" transform="translate(0 1.3)" opacity=".34"/>
          <path d="${rim}" fill="none" stroke="currentColor" stroke-width="5.6"/>
          <path d="${rim}" fill="none" transform="translate(0 1)" stroke-width="1.1"/>`+
          (neck==='polo'?`<path d="M-15 3L-23 12L-16 21L-6 13ZM15 3L23 12L16 21L6 13Z" fill="currentColor"/>
            <circle cy="23" r="1" fill="${cream}"/>`:''));
      }).join('');
  }

  function shirt([fabric,accent,sleeves,cuff,trim,motif,neck],index){
    return tag('kit-'+index,
      use('shape','transform="translate(1 3)" fill="#112637" opacity=".16"')+
      use('shape',`fill="${fabric}" stroke="#142334" stroke-opacity=".23"`)+
      `<g clip-path="${paint('outline')}">
        <g clip-path="${paint('body')}">${use(motif,`fill="${accent}" color="${accent}"`)}
        ${motif==='chest'?`<path d="M-40 41H40V45H-40Z" fill="${trim}"/>`:''}</g>
        ${use('arms',`fill="${sleeves}"`)}
        ${use('cuffs',`fill="${cuff}"`)}
        ${use('rims',`stroke="${trim}"`)}
        ${motif==='edge'||motif==='pipe'?use('shoulders',`stroke="${accent}"`):''}
        ${use('light')}
      </g>`+use(neck,`color="${cuff}" stroke="${trim}"`));
  }

  function equipment(){
    const paper='#fffdf3',rose='#cb3846',deep='#133c41',blue='#2c5e87',wood='#dbab70';
    const line=(d,stroke=deep,width=4)=>`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"/>`;
    const disk=(r,fill,cx=0,cy=0)=>`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
    const gloss=paint('gloss');
    const ball=(color,seams='',r=59)=>disk(r,color)+seams+disk(r,gloss);
    const art=(name,body)=>tag(name,`<ellipse cx="120" cy="132" rx="57" ry="6" fill="#112d3b" opacity=".11"/><g transform="translate(120 69)">${body}</g>`);
    const tilted=(angle,s)=>`<g transform="rotate(${angle})">${s}</g>`;
    const pair=(id,deg=24)=>use(id,`transform="translate(30 0) rotate(${deg})"`)+
      use(id,`transform="translate(-30 0) scale(-1 1) rotate(${deg})"`);
    const seam='M-38 -45Q6 -4 -38 45M38 -45Q-6 -4 38 45';
    const racquet=tag('racquet',
      `<path d="M-23 5L0 40L23 5" fill="none" stroke="${deep}" stroke-width="6"/>
      <ellipse cy="-23" rx="33" ry="43" fill="${paint('mesh')}" stroke="${deep}" stroke-width="8"/>
      <ellipse cy="-23" rx="33" ry="43" fill="none" stroke="#61aaa2" stroke-width="2"/>`+
      line('M0 34V77',deep,14)+line('M0 37V74',paper,9)+line('M-3 40L3 36M-3 51L3 47M-3 62L3 58M-3 73L3 69','#bdc8c0',2));
    const bat=tag('bat',`<rect x="-10" y="-3" width="20" height="74" rx="5" fill="${wood}" stroke="#a06c45" stroke-width="3"/>
      <ellipse cy="-23" rx="40" ry="44" stroke="${wood}" stroke-width="5" fill="currentColor"/>
      <ellipse cy="-23" rx="40" ry="44" fill="${gloss}"/>`+line('M0 29V64',deep,4));
    const glove=tag('glove',`<path d="M-27 53L-30 20Q-43 -17 -31 -39Q0 -64 31 -41Q40 -22 31 16L26 53Z" fill="${rose}" stroke="#9e2934" stroke-width="2"/>
      <path d="M-27 53L-30 20Q-43 -17 -31 -39Q0 -64 31 -41Q40 -22 31 16L26 53Z" fill="${gloss}"/>
      <path d="M17 25Q4 6 29 -15Q49 -25 44 2L29 32Z" fill="#a12032"/>
      <rect x="-28" y="29" width="56" height="27" rx="6" fill="${deep}"/>`+line('M-24 36H24',paper,4));
    const football=`<ellipse rx="79" ry="46" fill="currentColor" stroke="#876142" stroke-width="2"/>`+
      line('M-49 -33Q-35 0 -49 33M49 -33Q35 0 49 33',paper,9)+
      line('M-78 0Q0 -43 78 0','#583519',3)+
      line('M-23 -21H23M-18 -26V-16M-6 -26V-16M6 -26V-16M18 -26V-16',paper,4)+
      `<ellipse rx="79" ry="46" fill="${gloss}"/>`;
    const stick=tag('stick',line('M0 -72V48Q0 59 -9 59H-43',deep,12)+line('M0 -59V38',wood,7)+line('M-19 59H-34',rose,12));
    const stitch=(d,color)=>`<path d="${d}" fill="none" stroke="${color}" stroke-width="8" stroke-dasharray="2 5"/>`;
    const pad=`<path d="M-33 -40Q-71 -54 -76 -4L-83 33Q-82 60 -59 47L-33 21H33L59 47Q82 60 83 33L76 -4Q71 -54 33 -40Z"/>`;
    const bead=(x,y,c,r=32)=>`<g transform="translate(${x} ${y})">${ball(c,'',r)}</g>`;
    return gradient('gloss',[[0,white,.43],[43,white,.02],[84,'#061b36',.18],[97,'#06192b',.34],[100,'#011524',.49]],true)+
      `<pattern id="${ns}mesh" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#f3ede0" stroke="${deep}" stroke-width="1"/></pattern>`+
      racquet+bat+glove+stick+
      art('basket',tilted(-24,ball('#ea873e',line('M0 -59V59M-59 0H59'+seam,'#422a1f',4))))+
      art('tennis',use('racquet','transform="translate(-17 0) rotate(-35)"')+
        `<g transform="translate(40 14) rotate(25)">${ball('#d4de48',line('M-18 -21Q5 0 -18 21M18 -21Q-5 0 18 21',paper,4),28)}</g>`)+
      art('squash',use('racquet','transform="translate(-12 0) rotate(-35)"')+bead(36,23,ink)+disk(3,'#eec849',30,20)+disk(3,'#eec849',39,20))+
      art('paddles',use('bat','transform="translate(22 0) rotate(36)" color="#263941"')+
        use('bat','transform="translate(-22 0) rotate(-36)" color="#db4245"')+bead(18,19,paper,16))+
      art('shuttle',tilted(-34,`<path d="M-21 25L-51 -42Q0 -73 51 -42L21 25Z" fill="${paper}" stroke="${deep}" stroke-width="4"/>`+
        line('M-27 -51L-10 21M0 -54V21M27 -51L10 21M-39 -14Q0 -34 39 -14',blue,3)+
        `<path d="M-22 20V39A22 22 0 0 0 22 39V20Z" fill="${wood}" stroke="${deep}" stroke-width="3"/>`+line('M-21 23H21',deep,13)))+
      art('volley',ball('#f2c137',[0,120,240].map(a=>tilted(a,
        `<path d="M0 0Q-16 -39 31 -50Q51 -39 57 -13Q29 -28 0 0Z" fill="${blue}"/>`+
        line('M0 0Q-16 -39 31 -50M0 0Q29 -28 57 -13',paper,4))).join('')))+
      art('handball',ball(paper,`<path d="M0 -26L25 -8L16 21H-16L-25 -8ZM-31 -50L0 -29L31 -50Q0 -68 -31 -50ZM55 -20L28 -9L41 40Q67 17 55 -20ZM-55 -20L-28 -9L-41 40Q-67 17 -55 -20ZM-36 46L-14 26H14L36 46Q0 72 -36 46Z" fill="${rose}"/>`))+
      art('baseball',tilted(24,ball(paper,line(seam,rose,2)+stitch(seam,rose))))+
      art('cricket',tilted(26,ball('#a72635',line('M0 -59V59',paper,4)+stitch('M-10 -58V58M10 -58V58',wood))))+
      art('rugby',tilted(-28,`<g color="#cd8246">${football}</g>`))+
      art('gridiron',tilted(-28,`<g color="#89472d">${football}</g>`))+
      art('hockey',pair('stick',35)+`<rect x="-23" y="45" width="46" height="19" rx="5" fill="${ink}"/><ellipse cy="46" rx="23" ry="6" fill="#50616f"/>`)+
      art('field',pair('stick',35)+disk(15,'#ed7439',0,48)+disk(15,gloss,0,48))+
      art('snooker',bead(0,-29,'#c13642')+bead(-33,23,'#14685c')+bead(33,23,'#e1ac30'))+
      art('gloves',pair('glove',-19))+
      art('darts',disk(59,deep)+disk(49,paper)+disk(38,rose)+disk(26,paper)+disk(14,rose)+disk(59,gloss)+
        line('M0 0L60 -46',deep,6)+`<path d="M40 -29L48 -52L80 -65L71 -44L81 -38L52 -26Z" fill="${blue}"/>`)+
      art('pad',`<g fill="${deep}">${pad}</g><g fill="${gloss}">${pad}</g>`+
        line('M-57 -10H-27M-42 -25V5',paper,8)+disk(7,'#edb448',44,-23)+disk(7,'#de655a',58,-9)+
        disk(7,'#8ac7c7',30,-9)+disk(7,'#c4dd9e',44,5)+line('M-9 -9H9','#839c9f',5))+
      art('cup',line('M-40 -44H-66Q-61 0 -27 3M40 -44H66Q61 0 27 3M0 8V45','#bd812c',9)+
        `<path d="M-44 -55H44Q44 13 0 20Q-44 13 -44 -55Z" fill="#ebb947"/><path d="M-32 -49Q-32 -4 -5 9Q-19 -15 -19 -49Z" fill="#ffe89a"/>`+
        line('M-29 48H29',deep,13));
  }

  function mount(doc){
    if(!doc?.body || doc.getElementById(ns+'sprite'))return;
    const sprite=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    sprite.id=ns+'sprite';
    sprite.setAttribute('aria-hidden','true');
    sprite.setAttribute('focusable','false');
    sprite.setAttribute('width','0');
    sprite.setAttribute('height','0');
    sprite.setAttribute('style','position:absolute;overflow:hidden;pointer-events:none');
    // Only the fixed templates above enter the sprite, once per document.
    sprite.innerHTML='<defs>'+shirtShapes()+wardrobe.map(shirt).join('')+equipment()+'</defs>';
    doc.body.appendChild(sprite);
  }

  function markup(fixture){
    const doc=globalThis.document;
    mount(doc);
    const sport=typeof fixture?.sport==='string'?fixture.sport.trim().toLowerCase().replace(/[- ]/g,'_'):'';
    const football=shirts.has(sport);
    const el=doc?.documentElement?.lang?.startsWith('el');
    const label=football?(el?'Φανέλες με ενδεικτικά χρώματα':'Shirts in illustrative team colours'):
      (el?'Εικονογράφηση αθλήματος':'Sport illustration');
    const art=football?
      use(kit(fixture.away),'transform="translate(173 3) rotate(5 0 64)"')+
      use(kit(fixture.home),'transform="translate(67 6) rotate(-5 0 64)"'):
      use(sportArt.get(sport)||'cup');
    return `<svg class="studio-kits" viewBox="0 0 240 144" width="100%" height="100%" role="img" aria-label="${label}" focusable="false" stroke-linejoin="round" stroke-linecap="round">${art}</svg>`;
  }
  globalThis.studioKits=Object.freeze({markup});
})();
