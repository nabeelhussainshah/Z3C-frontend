FROM node:20-alpine AS build

WORKDIR /app

# Install exactly the versions in yarn.lock: the ones CI tested.
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --network-timeout 600000

COPY . .

ARG VITE_BASE_URL=http://localhost:5000/api/v1
ENV VITE_BASE_URL=${VITE_BASE_URL}

RUN yarn build

FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]