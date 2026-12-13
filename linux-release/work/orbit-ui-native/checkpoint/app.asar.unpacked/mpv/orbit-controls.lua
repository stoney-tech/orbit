local mp = require 'mp'
local assdraw = require 'mp.assdraw'
local visible_until = 0
local always = false
local controls = {}
local options={accent='92b0ff',next=''}
local credit_start=nil
local advance_sent=false
require('mp.options').read_options(options,'orbit-controls')
local hex=tostring(options.accent):match('^%x%x%x%x%x%x$') or '92b0ff'
local accent=(hex:sub(5,6)..hex:sub(3,4)..hex:sub(1,2)):upper()
local function esc(text)
    return tostring(text or ''):gsub('\\','\\\\'):gsub('{','\\{'):gsub('}','\\}'):gsub('[\r\n]',' ')
end
local function clock(t)
    t = math.max(0, math.floor(tonumber(t) or 0))
    if t >= 3600 then return string.format('%d:%02d:%02d', math.floor(t/3600), math.floor(t/60)%60, t%60) end
    return string.format('%d:%02d', math.floor(t/60), t%60)
end
local function rounded(a, x, y, w, h, r, color, alpha, border)
    local k = r * .5522848
    a:new_event(); a:append(string.format('{\\an7\\pos(0,0)\\bord%d\\shad0\\1c&H%s&\\1a&H%02X&\\3c&H%s&\\3a&H%02X&}',0,color,alpha,accent,255))
    a:draw_start(); a:move_to(x+r,y); a:line_to(x+w-r,y)
    a:bezier_curve(x+w-r+k,y,x+w,y+r-k,x+w,y+r);a:line_to(x+w,y+h-r)
    a:bezier_curve(x+w,y+h-r+k,x+w-r+k,y+h,x+w-r,y+h);a:line_to(x+r,y+h)
    a:bezier_curve(x+r-k,y+h,x,y+h-r+k,x,y+h-r);a:line_to(x,y+r)
    a:bezier_curve(x,y+r-k,x+r-k,y,x+r,y);a:draw_stop()
end
local function label(a, x, y, text, size, align, color)
    a:new_event();a:append(string.format('{\\an%d\\pos(%.1f,%.1f)\\fnSans\\fs%.1f\\bord0\\shad1\\1c&H%s&}',align or 5,x,y,size,color or 'F8F5F2'));a:append(esc(text))
end
local function button(a, x, y, w, h, text, action, size)
    rounded(a,x,y,w,h,h/2,'342D29',78,1)
    label(a,x+w/2,y+h/2,text,size or h*.32)
    controls[#controls+1]={x=x,y=y,w=w,h=h,action=action}
end
local function show() visible_until=mp.get_time()+5 end
local function action(name)
    show()
    if name=='back' then mp.commandv('quit')
    elseif name=='play' then mp.commandv('cycle','pause')
    elseif name=='rewind' then mp.commandv('seek','-15','relative')
    elseif name=='forward' then mp.commandv('seek','30','relative')
    elseif name=='volume-down' then mp.commandv('add','volume','-5')
    elseif name=='volume-up' then mp.commandv('add','volume','5')
    elseif name=='subtitles' then mp.commandv('cycle','sub')
    elseif name=='audio' then mp.commandv('cycle','audio')
    elseif name=='fullscreen' then mp.commandv('cycle','fullscreen') end
end
local function intro_end()
    local chapters=mp.get_property_native('chapter-list',{}) or {}
    local pos=mp.get_property_number('time-pos',0)
    for i,chapter in ipairs(chapters) do
        local title=tostring(chapter.title or ''):lower()
        local start=tonumber(chapter.time)
        local next_chapter=chapters[i+1]
        local finish=next_chapter and tonumber(next_chapter.time)
        if start and finish and pos>=start and pos<finish and (title:match('^intro$') or title:match('^opening$') or title:match('^opening credits$')) then return finish end
    end
end
local function credits_begin()
    if options.next=='' or advance_sent then return nil end
    local chapters=mp.get_property_native('chapter-list',{}) or {}
    local pos=mp.get_property_number('time-pos',0)
    local duration=mp.get_property_number('duration',0)
    if duration<=0 or pos<duration*.8 then return nil end
    for i,chapter in ipairs(chapters) do
        local title=tostring(chapter.title or ''):lower()
        local start=tonumber(chapter.time)
        local finish=chapters[i+1] and tonumber(chapters[i+1].time) or duration
        if start and pos>=start and pos<finish and (title=='credits' or title=='end credits' or title=='ending credits') then return start end
    end
end
local function draw()
    local w,h=mp.get_osd_size();if not w or not h or w<1 or h<1 then return end
    local buffering=mp.get_property_bool('paused-for-cache',false)
    local skip=intro_end()
    local credits=credits_begin()
    if credits then
        if not credit_start then credit_start=mp.get_property_number('time-pos',0) end
        if mp.get_property_number('time-pos',0)-credit_start>=5 then advance_sent=true;mp.commandv('quit','4') end
    else credit_start=nil end
    if not always and mp.get_time()>visible_until and not mp.get_property_bool('pause',false) and not buffering and not skip and not credits then mp.set_osd_ass(w,h,'');controls={};return end
    local a=assdraw.ass_new();controls={}
    local scale=math.max(.55,math.min(w/1280,h/720,1.5))
    local margin=30*scale;local panel_h=154*scale;local panel_y=h-panel_h-margin
    if credits then local left=math.max(0,math.ceil(5-(mp.get_property_number('time-pos',0)-credit_start)));rounded(a,w-margin-300*scale,panel_y-95*scale,300*scale,72*scale,16*scale,'28221E',60,0);label(a,w-margin-150*scale,panel_y-60*scale,'Next: '..options.next..' · '..left..'s',18*scale,5) end
    if skip then button(a,w-margin-180*scale,panel_y-70*scale,180*scale,48*scale,'Skip Intro','skip-intro',17*scale) end
    rounded(a,margin,panel_y,w-2*margin,panel_h,24*scale,'28221E',86,0)
    local duration=mp.get_property_number('duration',0);local pos=mp.get_property_number('time-pos',0)
    local title=mp.get_property('media-title','Video')
    label(a,margin+24*scale,panel_y+22*scale,title,18*scale,7)
    label(a,w-margin-24*scale,panel_y+22*scale,clock(pos)..' / '..clock(duration),16*scale,9,'D6D8E6')
    local sx=margin+24*scale;local sy=panel_y+57*scale;local sw=w-2*margin-48*scale
    rounded(a,sx,sy,sw,6*scale,3*scale,'FFFFFF',205,0)
    if duration>0 then rounded(a,sx,sy,math.max(6*scale,sw*math.min(1,pos/duration)),6*scale,3*scale,accent,25,0) end
    controls[#controls+1]={x=sx,y=sy-14*scale,w=sw,h=32*scale,action='seek',duration=duration}
    local by=panel_y+82*scale;local bh=52*scale;local gap=14*scale
    local center=w/2
    button(a,center-26*scale,by,52*scale,bh,mp.get_property_bool('pause',false) and '▶' or 'Ⅱ','play',24*scale)
    button(a,center-26*scale-(52*scale+gap),by,52*scale,bh,'−15','rewind',15*scale)
    button(a,center+26*scale+gap,by,52*scale,bh,'+30','forward',15*scale)
    local x=margin+24*scale
    button(a,x,by,52*scale,bh,'−','volume-down',24*scale);x=x+66*scale
    button(a,x,by,52*scale,bh,'+','volume-up',24*scale)
    local right=w-margin-24*scale
    for _,item in ipairs({{'Full','fullscreen'},{'Audio','audio'},{'Subs','subtitles'}}) do
        right=right-62*scale;button(a,right,by,62*scale,bh,item[1],item[2],14*scale);right=right-gap
    end
    button(a,margin,margin,90*scale,42*scale,'‹  Back','back',16*scale)
    if buffering then
        local buffered=mp.get_property_number('demuxer-cache-duration',0)
        label(a,w/2,h/2,'Buffering…',32*scale,5)
        if buffered and buffered>0 then label(a,w/2,h/2+42*scale,string.format('%.0f s buffered',buffered),16*scale,5) end
    end
    mp.set_osd_ass(w,h,a.text)
end
mp.add_forced_key_binding('MOUSE_MOVE','orbit-mouse',function()show()end,{complex=true})
mp.add_forced_key_binding('MBTN_LEFT','orbit-click',function()
    local x,y=mp.get_mouse_pos();if not x or not y then return end
    show()
    for i=#controls,1,-1 do
        local b=controls[i]
        if x>=b.x and x<=b.x+b.w and y>=b.y and y<=b.y+b.h then
            if b.action=='skip-intro' then local target=intro_end();if target then mp.commandv('seek',tostring(target),'absolute+exact') end
            elseif b.action=='seek' and b.duration>0 then mp.commandv('seek',tostring(math.max(0,math.min(100,(x-b.x)*100/b.w))),'absolute-percent+exact')
            else action(b.action) end
            return
        end
    end
    action('play')
end)
mp.register_script_message('orbit-show-controls',function(value)always=value=='always';show();draw()end)
mp.register_script_message('orbit-action',function(value)action(value);draw()end)
mp.register_event('file-loaded',function()credit_start=nil;advance_sent=false;show()end)
mp.add_periodic_timer(.2,draw)
show()
