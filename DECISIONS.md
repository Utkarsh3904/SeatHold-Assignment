# Booking decisions

## 1. Holding again

Allow one active hold per user and return HTTP 409 for another request.
The user can confirm, cancel, or wait for expiry before making another hold.
This keeps one countdown per browser and prevents users from reserving more than four seats simultaneously.

## 2. Three out of the last four seats

Reject the request with HTTP 400 and name the seat the request would leave alone.
The same seating rule applies at both row ends and when someone asks for the last three seats.
The user can choose a pair that keeps the remaining pair together or hold all four.

## 3. Server restart

Keep active holds and their original expiry dates in MongoDB.
After a restart, the same browser can recover its hold and confirm before the original deadline.
A hold that expires during downtime is released immediately when the server checks availability.
This gives users the time they were promised and uses the same expiry check after startup.
