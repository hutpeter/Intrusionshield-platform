"""Integration test from repo root with Node 24, Caddy 2.11.9, pexpect and curl.
Requires loopback ports 8443 and 9554 free. Uses disposable dummy data."""
import json, os, pathlib, pexpect, re, shutil, subprocess, tempfile, uuid, zipfile
from contextlib import ExitStack

root = pathlib.Path.cwd()
url = 'https://localhost:8443'
with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
    os.chdir(tmp)
    os.environ.update(LOCALAPPDATA=tmp, XDG_DATA_HOME=tmp, XDG_CONFIG_HOME=tmp,
                      NODE_ENV='development', RUBY_STERILE_PREVIEW='true')
    zipfile.ZipFile(root/'downloads/Tiger-Trials.zip').extractall()
    home = pathlib.Path('TigerWeb')
    home.mkdir()
    caddy = str(home.absolute()/'caddy.exe')
    os.symlink(shutil.which('caddy'), caddy)
    template = (root/'tools/tiger-https/Gateway').read_text()
    template = re.sub(r' tls \{.*?\n \}', ' tls internal', template, flags=re.S)
    password = subprocess.check_output([caddy,'hash-password'],input=b'test').decode().strip()
    (home/'Caddyfile').write_text(template.replace('DOMAIN','localhost:8443')
        .replace('HASH',password).replace('admin off','admin off\n skip_install_trust'))

    def menu(*args):
        child = pexpect.spawn('node manage.mjs', encoding='utf8', timeout=60)
        for arg in args:
            child.expect(': ')
            child.sendline(arg)
        child.expect(pexpect.EOF)
        return child.before

    def create(name):
        result = menu('n',name,'2099-01-01')
        users = {line.split()[0].split('-')[-1]: ':'.join(line.split())
                 for line in result.splitlines() if line.startswith('trial-')}
        assert set(users) == {'operator','reviewer','auditor'}
        return users

    alpha, beta = create('Alpha'), create('Beta')
    for command in [['node','server.mjs'],[caddy,'run','--config','TigerWeb/Caddyfile']]:
        proc = stack.enter_context(subprocess.Popen(command))
        stack.callback(proc.terminate)

    def call(user,path='/preview/session',status=200,session=None,body=None):
        jar = user.split(':')[0]
        args = ['curl','--retry','4','--retry-connrefused','-ksu',user,'-c',jar,'-b',jar,
                '-w','%{http_code}',url+path]
        if session:
            args += ['-H','Origin: '+url,'-H','Content-Type: application/json',
                     '-H','x-sterile-csrf: '+session['csrf'],'-d',json.dumps(body)]
        result = subprocess.check_output(args)
        assert int(result[-3:]) == status, (path,result[-3:])
        if status < 400:
            return json.loads(result[:-3])

    op = call(alpha['operator'])
    call(alpha['operator'],'/preview/inspection-example',201,op,{'requestId':str(uuid.uuid4())})
    for user, count in [(alpha['reviewer'],1),(beta['operator'],0),(alpha['auditor'],1)]:
        s = call(user)
        assert (s['tenantId']==op['tenantId']) == bool(count)
        assert len(call(user,'/api/v1/sterile/facilities/'+s['facilityId']+'/instruments')['items'])==count
    assert s['role']=='viewer'
    call(user,'/preview/login',403,s,{'role':'operator'})
    call(user,'/preview/inspection-example',403,s,{'requestId':str(uuid.uuid4())})
    menu('1','auditor','c','YES')
    call(user,status=403)
    menu('1','auditor','d','2099-01-02','YES')
    call(user,status=403)
    menu('1','auditor','r','2099-01-03','YES')
    assert call(user)['trial']['until']=='2099-01-03'
    menu('1','all','c','YES')
    for account in alpha.values():
        call(account,status=403)
    call(beta['operator'])
    print('Trial checks passed')
