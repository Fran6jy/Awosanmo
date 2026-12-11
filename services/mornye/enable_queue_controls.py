"""Expose Mornye's existing JobQueue controls through its authenticated REST routes."""
from pathlib import Path

routes = Path("/app/mornye/webapi/routes.py")
source = routes.read_text()
old = '''        if deps.adapter is None or deps.multiuser or deps.job_queue is not None:
            raise _fail(404, "This instance does not expose application job controls.")
        method = getattr(deps.adapter, f"{operation}_download")
'''
new = '''        if deps.job_queue is not None:
            job = deps.job_queue.get(job_id)
            if job is None or (deps.multiuser and job.owner != _owner(deps, request)):
                raise _fail(404, "No such job.")
            try:
                updated = getattr(deps.job_queue, operation)(job_id, job.owner)
            except ValueError as exc:
                raise _fail(409, str(exc)) from exc
            if updated is None:
                raise _fail(404, "No such job.")
            return JobOut.from_job(updated)
        if deps.adapter is None or deps.multiuser:
            raise _fail(404, "This instance does not expose application job controls.")
        method = getattr(deps.adapter, f"{operation}_download")
'''
if source.count(old) != 1:
    raise SystemExit("Mornye route version changed; refusing to patch")
routes.write_text(source.replace(old, new))
